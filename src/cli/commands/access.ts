/** `tsh` (Teleport) and `psql` through PgBouncer and Stunnel (task 10.6, R12.8). */
import { HOSTS, PRIVATE_IPS } from '../../data/network';
import { TSH_TTL_TICKS } from '../../sim/actions/reducer';
import { SIM_SECONDS_PER_TICK } from '../../sim/metrics/slo';
import { deadRatio } from '../../sim/metrics/data';
import type { World } from '../../sim/world/types';
import { pgTable, relativeTime, table } from '../format';
import { flagStr } from '../parse';
import { err, fail, lines, muted, out, type CliContext, type CliResult } from '../types';

export const TSH_SUBCOMMANDS = ['login', 'logout', 'status', 'ls', 'db', 'ssh'] as const;
export const DATABASES = ['pg-prod', 'pg-stage'] as const;

export function certValid(world: World): boolean {
  return (
    world.session.tshLoggedIn &&
    world.session.tshExpiresTick !== null &&
    world.tick < world.session.tshExpiresTick
  );
}

function remaining(world: World): string {
  const ticks = Math.max(0, (world.session.tshExpiresTick ?? 0) - world.tick);
  const s = ticks * SIM_SECONDS_PER_TICK;
  return `${Math.floor(s / 3600)}h${Math.floor((s % 3600) / 60)}m`;
}

function profile(world: World): string[] {
  return [
    `> Profile URL:        https://${HOSTS.teleport}:443`,
    '  Logged in as:       oncall',
    '  Cluster:            pulsegrid',
    '  Roles:              sre-oncall',
    '  Logins:             ubuntu',
    '  Kubernetes:         enabled',
    `  Valid until:        in ${remaining(world)} [short-lived certificate, ${(TSH_TTL_TICKS * SIM_SECONDS_PER_TICK) / 3600}h TTL]`,
    '  Extensions:         permit-port-forwarding, permit-pty',
  ];
}

export function tshCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const [sub, sub2, arg] = p.positionals;
  switch (sub) {
    case 'login': {
      const proxy = flagStr(p, 'proxy');
      if (proxy && proxy.replace(/:443$/, '') !== HOSTS.teleport)
        return fail(`ERROR: unknown proxy "${proxy}". PulseGrid's proxy is ${HOSTS.teleport}.`);
      return {
        lines: [
          muted(
            `Opening browser for SSO login at https://${HOSTS.teleport}/web/login … done (simulated)`,
          ),
        ],
        actions: [{ type: 'tsh/login', user: flagStr(p, 'user') ?? 'oncall' }],
        after: (w) => profile(w).map(out),
      };
    }
    case 'logout':
      return { lines: [], actions: [{ type: 'tsh/logout' }] };
    case 'status':
      if (!world.session.tshLoggedIn) return { lines: [out('Not logged in.')] };
      if (!certValid(world))
        return { lines: [err('Your certificate has expired. Run tsh login again.')] };
      return { lines: profile(world).map(out) };
    case 'ls':
      if (!certValid(world))
        return fail('ERROR: not logged in. Run: tsh login --proxy=' + HOSTS.teleport);
      return {
        lines: table(
          ['Node Name', 'Address', 'Labels'],
          [
            ['bastion-01', `${PRIVATE_IPS.bastion}:3022`, 'role=bastion'],
            ['obs-vm-01', `${PRIVATE_IPS.obsVm}:3022`, 'role=observability'],
          ],
        ).map(out),
      };
    case 'db': {
      if (!certValid(world))
        return fail('ERROR: not logged in. Run: tsh login --proxy=' + HOSTS.teleport);
      if (sub2 === 'ls') {
        return {
          lines: table(
            ['Name', 'Description', 'Allowed Users', 'Labels'],
            [
              [
                'pg-prod',
                'Managed Postgres (prod) via PgBouncer + Stunnel',
                '[readonly sre]',
                'env=prod',
              ],
              [
                'pg-stage',
                'Managed Postgres (stage) via PgBouncer + Stunnel',
                '[readonly sre]',
                'env=stage',
              ],
            ],
          ).map(out),
        };
      }
      if (sub2 === 'login' || sub2 === 'connect') {
        if (!arg || !(DATABASES as readonly string[]).includes(arg))
          return fail(`ERROR: database "${arg ?? ''}" not found. Run tsh db ls.`);
        return {
          lines: [],
          actions: [{ type: 'tsh/dbLogin', db: arg }],
          after: () => [
            out(
              `Logged into database ${arg}. Connection: Teleport → PgBouncer ${PRIVATE_IPS.pgbouncer}:6432 → Stunnel (TLS) → Postgres ${PRIVATE_IPS.postgres}:5432`,
            ),
            muted('Run queries with: psql -c "<sql>"'),
          ],
        };
      }
      return fail('usage: tsh db (ls|login <db>|connect <db>)');
    }
    case 'ssh':
      return fail(
        'Interactive shells are not simulated. Use kubectl, docker, or psql from this terminal.',
      );
  }
  return {
    lines: lines(
      `Usage: tsh <command>\nCommands: ${TSH_SUBCOMMANDS.join(', ')}\nStart with: tsh login --proxy=${HOSTS.teleport}`,
    ),
  };
}

const SUPPORTED_SQL = [
  'SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC',
  'SELECT state, count(*) FROM pg_stat_activity GROUP BY state',
  'SHOW POOLS',
  'SHOW autovacuum',
  'VACUUM <table>',
  'SELECT 1',
];

export function psqlCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  if (!world.session.tshLoggedIn) {
    return {
      lines: [
        err('psql: error: connection to server failed: no valid Teleport certificate'),
        muted(
          'PulseGrid has no shared database passwords. Teleport issues a short-lived certificate after SSO, and the DB proxy checks it.',
        ),
        muted(`Run: tsh login --proxy=${HOSTS.teleport}`),
      ],
    };
  }
  if (!certValid(world))
    return fail('psql: error: SSL error: certificate has expired. Run tsh login again.');
  const sql = flagStr(p, 'c', 'command');
  if (!sql)
    return fail(
      `psql: interactive mode is not simulated. Use psql -c "<sql>".\nSupported:\n  ${SUPPORTED_SQL.join('\n  ')}`,
    );
  const q = sql.trim().replace(/;$/, '').replace(/\s+/g, ' ');
  const db = world.session.tshDb ?? 'pg-prod';
  const banner = muted(
    `-- ${db} via teleport → pgbouncer ${PRIVATE_IPS.pgbouncer}:6432 (transaction pool) → stunnel TLS → postgres ${PRIVATE_IPS.postgres}:5432`,
  );
  const pg = world.data.postgres;
  if (/pg_stat_user_tables/i.test(q)) {
    const rows = [...pg.tables];
    if (/order by n_dead_tup desc/i.test(q)) rows.sort((a, b) => b.deadTup - a.deadTup);
    else rows.sort((a, b) => a.name.localeCompare(b.name));
    const withPct = /dead_pct|n_live_tup/i.test(q);
    return {
      lines: [
        banner,
        ...pgTable(
          [
            'relname',
            ...(withPct ? ['n_live_tup'] : []),
            'n_dead_tup',
            'dead_pct',
            'last_autovacuum',
          ],
          rows.map((t) => [
            t.name,
            ...(withPct ? [t.liveTup] : []),
            t.deadTup,
            (deadRatio(t) * 100).toFixed(1),
            t.lastAutovacuumTick === null ? '' : relativeTime(world.tick - t.lastAutovacuumTick),
          ]),
        ).map(out),
      ],
    };
  }
  if (/pg_stat_activity/i.test(q)) {
    const conns = world.metrics.data.pgConnections;
    return {
      lines: [
        banner,
        ...pgTable(
          ['state', 'count'],
          [
            ['active', Math.round(conns * 0.3)],
            ['idle', Math.round(conns * 0.7)],
          ],
        ).map(out),
      ],
    };
  }
  if (/^show pools$/i.test(q)) {
    return {
      lines: [
        banner,
        ...pgTable(
          ['database', 'user', 'cl_active', 'cl_waiting', 'sv_active', 'sv_idle', 'pool_mode'],
          [
            [
              'pulsegrid',
              'app',
              180,
              0,
              12,
              world.data.pgbouncer.defaultPoolSize - 12,
              world.data.pgbouncer.poolMode,
            ],
          ],
        ).map(out),
      ],
    };
  }
  if (/^show autovacuum$/i.test(q))
    return {
      lines: [banner, ...pgTable(['autovacuum'], [[pg.autovacuum ? 'on' : 'off']]).map(out)],
    };
  if (/^select 1$/i.test(q)) return { lines: [banner, ...pgTable(['?column?'], [[1]]).map(out)] };
  const vac = /^vacuum(?:\s*\([^)]*\))?(?:\s+(\w+))?$/i.exec(q);
  if (vac) {
    const table = vac[1];
    return { lines: [banner], actions: [{ type: 'db/vacuum', ...(table ? { table } : {}) }] };
  }
  if (/^alter system/i.test(q)) {
    return {
      lines: [
        banner,
        err('ERROR:  permission denied to set parameter'),
        muted(
          'Managed Postgres parameters (like autovacuum) are set in the provider parameter group, not with ALTER SYSTEM.',
        ),
      ],
    };
  }
  return {
    lines: [
      banner,
      err('This query is not simulated. Supported:'),
      ...SUPPORTED_SQL.map((s) => muted(`  ${s}`)),
    ],
  };
}
