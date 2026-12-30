/** `tsh ssh <host> -- <command>`: a small set of commands on the Obs-VM and the bastion. */
import { HOSTS, PRIVATE_IPS } from '../../data/network';
import { targetSeries } from '../../sim/metrics/obs';
import { ANSIBLE_HOST_VARS_PATH, OBS_VM } from '../../sim/world/opsConfig';
import type { World } from '../../sim/world/types';
import { relativeTime } from '../format';
import { err, fail, lines, muted, out, type CliContext, type CliResult, type Line } from '../types';
import { certValid } from './access';

export const SSH_HOSTS = ['bastion-01', OBS_VM] as const;

/** Synthetic breakdown of the baseline series by metric name. */
const BASELINE_METRICS: [string, number][] = [
  ['container_cpu_usage_seconds_total', 0.22],
  ['container_memory_working_set_bytes', 0.18],
  ['kube_pod_status_phase', 0.12],
  ['http_server_request_duration_seconds_bucket', 0.2],
  ['node_cpu_seconds_total', 0.08],
  ['up', 0.02],
  ['other', 0.18],
];

function tsdbStatus(w: World): Line[] {
  const p = w.obs.prometheus;
  const counts: [string, number][] = [
    ...p.families
      .filter((f) => !p.dropMetrics.includes(f.name))
      .map((f): [string, number] => [
        f.name,
        Math.round(f.series * (p.series / Math.max(1, targetSeries(p)))),
      ]),
    ...BASELINE_METRICS.filter(([n]) => n !== 'other').map(([n, share]): [string, number] => [
      n,
      Math.round(p.baselineSeries * share),
    ]),
  ].sort((a, b) => b[1] - a[1]);
  const doc = {
    status: 'success',
    data: {
      headStats: { numSeries: Math.round(p.series), chunkCount: Math.round(p.series * 1.4) },
      seriesCountByMetricName: counts.slice(0, 8).map(([name, value]) => ({ name, value })),
      retention: { time: `${p.timeCapDays}d`, size: `${p.sizeCapGb}GB` },
    },
  };
  return lines(JSON.stringify(doc, null, 2));
}

function ufwStatus(w: World, numbered: boolean): Line[] {
  const vm = w.vms[OBS_VM];
  if (!vm) return [err('ufw: not installed')];
  return [
    out('Status: active'),
    out(''),
    out('     To                         Action      From'),
    out('     --                         ------      ----'),
    ...vm.ufw.map((r, i) =>
      out(
        `${numbered ? `[${String(i + 1).padStart(2)}] ` : ''}${`${r.port}/${r.proto}`.padEnd(27)}ALLOW IN    ${r.from}`,
      ),
    ),
  ];
}

function reconcileStatus(w: World): Line[] {
  const vm = w.vms[OBS_VM];
  if (!vm) return [err('Unit ansible-reconcile.service could not be found.')];
  const r = vm.reconcile;
  const nextIn = Math.max(0, r.everyTicks - (w.tick - r.lastRunTick));
  return [
    out('● ansible-reconcile.timer - Reconcile obs-vm-01 from pulsegrid/gitops'),
    out(
      `     Loaded: loaded (/etc/systemd/system/ansible-reconcile.timer; ${r.enabled ? 'enabled' : 'disabled'})`,
    ),
    out(`     Active: ${r.enabled ? 'active (waiting)' : 'inactive (dead)'}`),
    out(
      `    Trigger: ${r.enabled ? `next run in ${nextIn} tick(s) (hourly on real hosts; compressed here)` : 'n/a'}`,
    ),
    out(`   Last run: ${relativeTime(w.tick - r.lastRunTick)}`),
    out('   Triggers: ● ansible-reconcile.service'),
    out('    Service: ExecStart=/opt/ops/reconcile.sh'),
    muted('Logs: tail -n 20 /var/log/ansible/reconcile.log'),
  ];
}

const RECONCILE_SH = `#!/usr/bin/env bash
# /opt/ops/reconcile.sh: run hourly by ansible-reconcile.timer
set -euo pipefail
cd /opt/ops/gitops && git pull --ff-only origin main
ansible-playbook -i inventory/hosts.yml site.yml --limit "$(hostname)" \\
  -e @${ANSIBLE_HOST_VARS_PATH} 2>&1 | tee -a /var/log/ansible/reconcile.log
# The ufw role resets the firewall to ufw_rules. Rules added by hand are removed.`;

function onHost(w: World, host: string, argv: string[]): CliResult {
  const words = argv[0] === 'sudo' ? argv.slice(1) : argv;
  const sudo = argv[0] === 'sudo';
  const [cmd, ...rest] = words;
  const vm = w.vms[OBS_VM];
  const needSudo = () => fail(`${cmd}: you need to be root to perform this command (try sudo)`);
  if (cmd === 'hostname') return { lines: [out(host)] };
  if (host !== OBS_VM)
    return fail(
      `${cmd ?? ''}: not simulated on ${host}. The bastion only runs the Teleport agents.`,
    );
  switch (cmd) {
    case 'ufw': {
      if (!sudo) return needSudo();
      const [sub] = rest;
      if (sub === 'status') return { lines: ufwStatus(w, rest.includes('numbered')) };
      const del = sub === 'delete';
      const words2 = del ? rest.slice(1) : rest;
      if (words2[0] !== 'allow')
        return fail(
          'usage: sudo ufw allow from <cidr> to any port <port> [proto tcp]  |  sudo ufw delete allow from <cidr> to any port <port>  |  sudo ufw status',
        );
      const from = words2[words2.indexOf('from') + 1];
      const portIdx = words2.indexOf('port');
      const port = Number(portIdx >= 0 ? words2[portIdx + 1] : NaN);
      const proto = words2.includes('udp') ? 'udp' : 'tcp';
      if (!from || !words2.includes('from') || !Number.isInteger(port))
        return fail(
          'ERROR: this lab needs an explicit source and port: sudo ufw allow from <cidr> to any port <port> proto tcp',
        );
      if (!/^\d+\.\d+\.\d+\.\d+(\/\d+)?$/.test(from))
        return fail(`ERROR: Bad source address ${from}`);
      return del
        ? { lines: [], actions: [{ type: 'vm/ufwDelete', vm: host, port, from }] }
        : { lines: [], actions: [{ type: 'vm/ufwAllow', vm: host, port, proto, from }] };
    }
    case 'systemctl': {
      const [verb, unitRaw = ''] = rest;
      const unit = unitRaw.replace(/\.(timer|service)$/, '');
      if (verb === 'list-timers')
        return {
          lines: [
            out('NEXT                         LEFT    LAST    UNIT'),
            out(
              `(next reconcile)             ${vm?.reconcile.enabled ? 'soon' : 'n/a '}    ${relativeTime(w.tick - (vm?.reconcile.lastRunTick ?? 0))}  ansible-reconcile.timer`,
            ),
          ],
        };
      if (unit !== 'ansible-reconcile') return fail(`Unit ${unitRaw}.service could not be found.`);
      if (verb === 'status') return { lines: reconcileStatus(w) };
      if (verb === 'start' || verb === 'stop' || verb === 'enable' || verb === 'disable') {
        if (!sudo) return fail('Failed: Interactive authentication required. (try sudo)');
        return {
          lines:
            verb === 'start'
              ? [muted('Started ansible-reconcile.service (runs on the next tick).')]
              : [],
          actions: [{ type: 'vm/reconcile', vm: host, op: verb }],
          quietActions: true,
        };
      }
      return fail(`usage: systemctl (status|start|stop|enable|disable) ansible-reconcile`);
    }
    case 'tail':
    case 'cat': {
      const file = rest.filter((x) => !x.startsWith('-') && !/^\d+$/.test(x))[0];
      if (file === '/var/log/ansible/reconcile.log') {
        const n = Number(rest[rest.indexOf('-n') + 1]) || 20;
        const log = vm?.reconcile.log ?? [];
        return {
          lines: log.length
            ? (cmd === 'tail' ? log.slice(-n) : log).map((l) => ({
                text: l,
                ...(/FAILED|removed/.test(l) ? { tone: 'warn' as const } : {}),
              }))
            : [muted('(empty: the playbook has not run since boot)')],
        };
      }
      if (file === '/opt/ops/reconcile.sh') return { lines: lines(RECONCILE_SH) };
      return fail(
        `${cmd}: ${file ?? ''}: No such file or directory (simulated files: /var/log/ansible/reconcile.log, /opt/ops/reconcile.sh)`,
      );
    }
    case 'curl': {
      const url = rest.find((x) => !x.startsWith('-')) ?? '';
      if (/^(https?:\/\/)?localhost:9090\/api\/v1\/status\/tsdb\/?$/.test(url))
        return { lines: tsdbStatus(w) };
      return fail(`curl: only localhost:9090/api/v1/status/tsdb is simulated on ${host}`);
    }
    case 'docker':
      return {
        lines: [
          muted(
            'docker runs on this host; use the docker command directly in this terminal (it targets obs-vm-01).',
          ),
        ],
      };
  }
  return fail(
    `${cmd ?? ''}: not simulated on ${host}. Try: sudo ufw status, systemctl status ansible-reconcile, tail -n 20 /var/log/ansible/reconcile.log`,
  );
}

export function sshCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  if (!certValid(world))
    return fail(`ERROR: not logged in. Run: tsh login --proxy=${HOSTS.teleport}`);
  const target = p.positionals[1];
  if (!target) return fail('usage: tsh ssh [user@]<host> -- <command>');
  const host = target.includes('@') ? (target.split('@')[1] ?? '') : target;
  if (!(SSH_HOSTS as readonly string[]).includes(host))
    return fail(`ERROR: no node named "${host}". Run tsh ls.`);
  const argv = p.rest.length
    ? p.rest
    : p.positionals
        .slice(2)
        .flatMap((x) => x.split(/\s+/))
        .filter(Boolean);
  if (argv.length === 0)
    return fail(
      `Interactive shells are not simulated. Run one command: tsh ssh ${host} -- sudo ufw status`,
    );
  const r = onHost(world, host, argv);
  return {
    ...r,
    lines: [
      muted(`(ubuntu@${host}, ${host === OBS_VM ? PRIVATE_IPS.obsVm : PRIVATE_IPS.bastion})`),
      ...r.lines,
    ],
  };
}
