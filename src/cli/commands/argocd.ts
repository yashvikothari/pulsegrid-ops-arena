/** `argocd app ...` (task 10.4). */
import { GITOPS_REPO, HOSTS } from '../../data/network';
import { appNamespace, diffTexts } from '../../sim/controllers/appSource';
import { drift } from '../../sim/world/selectors';
import type { ArgoApp, World } from '../../sim/world/types';
import { unifiedDiff } from '../../sim/world/git';
import { relativeTime, table } from '../format';
import { flagStr, hasFlag } from '../parse';
import { suggest } from '../suggest';
import { err, fail, lines, muted, out, type CliContext, type CliResult, type Line } from '../types';

export const ARGOCD_APP_SUBCOMMANDS = [
  'list',
  'get',
  'diff',
  'sync',
  'history',
  'set',
  'rollback',
] as const;

const SERVER: Record<ArgoApp['env'], string> = {
  dev: 'https://kubernetes.default.svc',
  stage: 'stage-managed',
  prod: 'prod-managed',
};

function policy(app: ArgoApp): string {
  return app.autoSync ? `Auto${app.selfHeal ? '-SelfHeal' : ''}` : '<none>';
}

function findApp(
  world: World,
  name: string | undefined,
): { ok: true; app: ArgoApp } | { ok: false; res: CliResult } {
  const app = name ? world.argo.apps[name] : undefined;
  if (app) return { ok: true, app };
  const s = name ? suggest(name, Object.keys(world.argo.apps)) : undefined;
  return {
    ok: false,
    res: {
      lines: [
        err(
          `FATA[0000] rpc error: code = NotFound desc = applications.argoproj.io "${name ?? ''}" not found`,
        ),
        muted(
          s
            ? `hint: did you mean "${s}"?`
            : 'hint: app names are <service>-<env>, for example pulse-api-prod. Run argocd app list.',
        ),
      ],
    },
  };
}

/** Resource rows for the app's tree in `argocd app get`. */
function resourceRows(world: World, app: ArgoApp, items: { field: string }[]): string[][] {
  const c = world.clusters[app.env];
  if (app.kind === 'jobs') {
    return Object.values(c.cronJobs).map((cj) => {
      const last = cj.runs[cj.runs.length - 1];
      return [
        'batch',
        'CronJob',
        cj.namespace,
        cj.name,
        items.some((d) => d.field === `cronJobs.${cj.name}`) ? 'OutOfSync' : 'Synced',
        last?.status === 'Failed' ? 'Degraded' : 'Healthy',
      ];
    });
  }
  if (!app.workload) return [];
  const wl = c.workloads[app.workload];
  const kind = wl.kind === 'Rollout' ? 'Rollout' : 'Deployment';
  const group = wl.kind === 'Rollout' ? 'argoproj.io' : 'apps';
  const resStatus = items.some((d) => d.field !== 'networkPolicy') ? 'OutOfSync' : 'Synced';
  const rows: string[][] = [
    ['', 'Service', wl.namespace, wl.name, 'Synced', 'Healthy'],
    [group, kind, wl.namespace, wl.name, resStatus, app.health],
  ];
  const np = c.networkPolicies.find((x) => x.podSelector.app === app.workload);
  if (np)
    rows.push([
      'networking.k8s.io',
      'NetworkPolicy',
      np.namespace,
      np.name,
      items.some((d) => d.field === 'networkPolicy') ? 'OutOfSync' : 'Synced',
      '',
    ]);
  return rows;
}

function appGet(world: World, app: ArgoApp): Line[] {
  const items = drift(world, app.name);
  const syncLine =
    app.sync === 'Syncing'
      ? `Syncing to main (${app.operation?.revision ?? world.git.remoteHead})`
      : app.sync === 'Synced'
        ? `Synced to main (${app.syncedRevision})`
        : app.sync === 'Unknown'
          ? `Unknown (ComparisonError)`
          : `OutOfSync from main (${world.git.remoteHead})`;
  const L: Line[] = [
    `Name:               argocd/${app.name}`,
    'Project:            default',
    `Server:             ${SERVER[app.env]}`,
    `Namespace:          ${appNamespace(world, app)}`,
    `URL:                https://${HOSTS.argocd}/applications/${app.name}`,
    `Repo:               https://${GITOPS_REPO}.git`,
    'Target:             main',
    `Path:               ${app.path.replace(/\/values\.yaml$/, '')}`,
    `Sync Policy:        ${app.autoSync ? 'Automated' : 'Manual'}${app.autoSync ? ` (selfHeal: ${app.selfHeal})` : ''}`,
    `Sync Status:        ${syncLine}`,
    `Health Status:      ${app.health}`,
  ].map(out);
  if (app.lastError) L.push(err(`Condition:          ComparisonError: ${app.lastError}`));
  if (items.length > 0) {
    L.push(out(''), out('Drift (live differs from git):'));
    for (const d of items) L.push(out(`  ${d.field}: live=${d.live} git=${d.desired}`));
  }
  const rows = resourceRows(world, app, items);
  L.push(
    out(''),
    ...table(['GROUP', 'KIND', 'NAMESPACE', 'NAME', 'STATUS', 'HEALTH'], rows).map(out),
  );
  return L;
}

export function argocdCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const [group, sub, name] = p.positionals;
  if (group === 'login')
    return { lines: [out(`'oncall' logged in successfully. Context '${HOSTS.argocd}' updated`)] };
  if (group === 'version')
    return { lines: lines('argocd: v2.12.4\nargocd-server: v2.12.4 (dev-k3s)') };
  if (group !== 'app') {
    return {
      lines: lines(
        'Usage: argocd app <list|get|diff|sync|history|set> [name]\nOne ArgoCD on dev-k3s manages dev, stage, and prod. App names look like pulse-api-prod.',
      ),
    };
  }
  switch (sub) {
    case 'list': {
      const apps = Object.values(world.argo.apps);
      return {
        lines: table(
          ['NAME', 'CLUSTER', 'NAMESPACE', 'STATUS', 'HEALTH', 'SYNCPOLICY', 'PATH'],
          apps.map((a) => [
            a.name,
            SERVER[a.env],
            appNamespace(world, a),
            a.sync,
            a.health,
            policy(a),
            a.path.replace(/\/values\.yaml$/, ''),
          ]),
        ).map(out),
      };
    }
    case 'get': {
      const r = findApp(world, name);
      return r.ok ? { lines: appGet(world, r.app) } : r.res;
    }
    case 'diff': {
      const r = findApp(world, name);
      if (!r.ok) return r.res;
      const texts = diffTexts(world, r.app);
      if (!texts.ok) return fail(`FATA[0000] ComparisonError: ${texts.error}`);
      const diff = unifiedDiff(r.app.path, texts.live, texts.git).slice(2);
      if (diff.length === 0) return { lines: [muted('(no differences: live state matches git)')] };
      const wl = r.app.workload ? world.clusters[r.app.env].workloads[r.app.workload] : undefined;
      const header = wl
        ? `${wl.kind === 'Rollout' ? 'argoproj.io' : 'apps'}/${wl.kind} ${wl.namespace}/${wl.name}`
        : `batch/CronJob pulsegrid/* (${r.app.name})`;
      return {
        lines: [
          out(`===== ${header} ======`),
          muted('(- live in cluster, + desired in git)'),
          ...diff.map((l) => ({
            text: l,
            tone: l.startsWith('+')
              ? ('ok' as const)
              : l.startsWith('-')
                ? ('err' as const)
                : ('muted' as const),
          })),
        ],
      };
    }
    case 'sync': {
      const r = findApp(world, name);
      if (!r.ok) return r.res;
      return {
        lines: [],
        actions: [{ type: 'argo/sync', app: r.app.name }],
        after: () => [
          out(`Operation:          Sync`),
          out(`Sync Revision:      ${world.git.remoteHead}`),
          out('Phase:              Running'),
          muted('ArgoCD applies the change in about 3 seconds.'),
        ],
      };
    }
    case 'history': {
      const r = findApp(world, name);
      if (!r.ok) return r.res;
      return {
        lines: table(
          ['ID', 'DATE', 'REVISION'],
          r.app.history.map((h) => [
            h.id,
            relativeTime(world.tick - h.tick),
            `main (${h.revision})`,
          ]),
        ).map(out),
      };
    }
    case 'set': {
      const r = findApp(world, name);
      if (!r.ok) return r.res;
      const policyFlag = flagStr(p, 'sync-policy');
      const sh = p.flags['self-heal'];
      let autoSync: boolean | undefined;
      let selfHeal: boolean | undefined;
      if (policyFlag !== undefined) {
        if (policyFlag === 'automated' || policyFlag === 'auto' || policyFlag === 'automatic')
          autoSync = true;
        else if (policyFlag === 'none') autoSync = false;
        else return fail(`FATA[0000] invalid sync policy "${policyFlag}". Use automated or none.`);
      }
      if (sh !== undefined) selfHeal = sh === true || sh === 'true';
      if (autoSync === undefined && selfHeal === undefined)
        return fail(
          'FATA[0000] nothing to set. Use --sync-policy automated|none or --self-heal[=false]',
        );
      if (selfHeal && !(autoSync ?? r.app.autoSync))
        return fail('FATA[0000] --self-heal requires --sync-policy automated');
      return {
        lines: [],
        actions: [
          {
            type: 'argo/setPolicy',
            app: r.app.name,
            ...(autoSync !== undefined ? { autoSync } : {}),
            ...(selfHeal !== undefined ? { selfHeal } : {}),
          },
        ],
      };
    }
    case 'rollback': {
      const r = findApp(world, name);
      if (!r.ok) return r.res;
      if (r.app.autoSync) {
        return {
          lines: [
            err(
              `FATA[0000] rpc error: code = FailedPrecondition desc = rollback cannot be initiated when auto-sync is enabled`,
            ),
            muted(
              'With auto-sync on, git is the only way to roll back: revert the commit and push.',
            ),
          ],
        };
      }
      return fail(
        'rollback to a previous revision is not simulated. Revert the commit in git instead.',
      );
    }
  }
  if (hasFlag(p, 'help'))
    return { lines: lines('argocd app <list|get|diff|sync|history|set|rollback>') };
  const s = sub ? suggest(sub, ARGOCD_APP_SUBCOMMANDS) : undefined;
  return fail(
    `Error: unknown command "${sub ?? ''}" for "argocd app"${s ? `\nDid you mean "${s}"?` : ''}`,
  );
}
