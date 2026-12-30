/** `kubectl argo rollouts` plugin (task 10.4). */
import { readyPods } from '../../sim/controllers/kube';
import type { EnvId, Workload, World } from '../../sim/world/types';
import { age } from '../format';
import type { ParsedArgs } from '../parse';
import { suggest } from '../suggest';
import { err, fail, lines, muted, out, type CliContext, type CliResult } from '../types';
import { isWorkloadName, resolveEnv } from './common';

export const ROLLOUTS_SUBCOMMANDS = [
  'get',
  'list',
  'promote',
  'abort',
  'retry',
  'status',
  'set',
  'undo',
] as const;

const ICON: Record<NonNullable<Workload['rollout']>['phase'], string> = {
  Healthy: '✔ Healthy',
  Progressing: '◌ Progressing',
  Paused: '॥ Paused',
  Degraded: '✖ Degraded',
};

function findRollout(
  world: World,
  env: EnvId,
  name: string | undefined,
): { ok: true; wl: Workload } | { ok: false; res: CliResult } {
  if (!name) return { ok: false, res: fail('error: rollout name is required') };
  const wl = isWorkloadName(name) ? world.clusters[env].workloads[name] : undefined;
  if (!wl || wl.kind !== 'Rollout' || !wl.rollout) {
    const rollouts = Object.values(world.clusters[env].workloads)
      .filter((w) => w.kind === 'Rollout')
      .map((w) => w.name);
    return {
      ok: false,
      res: {
        lines: [
          err(`Error: rollouts.argoproj.io "${name}" not found`),
          muted(
            rollouts.length
              ? `Rollouts in ${env}: ${rollouts.join(', ')}`
              : `There are no Rollouts in ${env}. Workloads there are Deployments.`,
          ),
        ],
      },
    };
  }
  return { ok: true, wl };
}

export function rolloutTree(world: World, wl: Workload): string[] {
  const ro = wl.rollout;
  if (!ro) return [];
  const tagOf = (hash: string) => wl.replicaSets.find((r) => r.hash === hash)?.tag ?? '?';
  const images = [`${wl.image}:${tagOf(ro.activeRs)} (stable, active)`];
  if (ro.previewRs) images.push(`${wl.image}:${tagOf(ro.previewRs)} (preview)`);
  const updated = wl.pods.filter((p) => p.rsHash === wl.currentRs).length;
  const L = [
    `Name:            ${wl.name}`,
    `Namespace:       ${wl.namespace}`,
    `Status:          ${ICON[ro.phase]}`,
    ...(ro.message ? [`Message:         ${ro.message}`] : []),
    'Strategy:        BlueGreen',
    `Images:          ${images[0]}`,
    ...images.slice(1).map((i) => `                 ${i}`),
    'Replicas:',
    `  Desired:       ${wl.replicas}`,
    `  Current:       ${wl.pods.length}`,
    `  Updated:       ${updated}`,
    `  Ready:         ${wl.pods.filter((p) => p.ready).length}`,
    `  Available:     ${readyPods(wl, ro.activeRs).length}`,
    `AutoPromotion:   ${ro.autoPromotionEnabled ? 'enabled' : 'disabled (promote manually)'}`,
    '',
    'NAME                                     KIND        STATUS         AGE   INFO',
    `⟳ ${wl.name.padEnd(38)} Rollout     ${ICON[ro.phase].padEnd(14)} ${age(world.tick - wl.createdTick)}`,
  ];
  const sets = [...wl.replicaSets]
    .filter((r) => r.hash === ro.activeRs || r.hash === ro.previewRs)
    .sort((a, b) => b.createdTick - a.createdTick);
  sets.forEach((rs, i) => {
    const last = i === sets.length - 1;
    const info = rs.hash === ro.activeRs ? 'stable,active' : 'preview';
    const pods = wl.pods.filter((p) => p.rsHash === rs.hash);
    const ready = pods.filter((p) => p.ready).length;
    const status = ready >= wl.replicas ? '✔ Healthy' : '◌ Progressing';
    L.push(`${last ? '└' : '├'}──# revision:${wl.replicaSets.indexOf(rs) + 1}`);
    const pad = last ? '   ' : '│  ';
    L.push(
      `${pad}└──⧉ ${`${wl.name}-${rs.hash}`.padEnd(32)} ReplicaSet  ${status.padEnd(14)} ${age(world.tick - rs.createdTick).padEnd(5)} ${info}`,
    );
    pods.forEach((p, j) => {
      const branch = j === pods.length - 1 ? '└' : '├';
      L.push(
        `${pad}   ${branch}──□ ${p.name.padEnd(29)} Pod         ${(p.ready ? '✔ Running' : '◌ Starting').padEnd(14)} ${age(world.tick - p.createdTick).padEnd(5)} ready:${p.ready ? 1 : 0}/1`,
      );
    });
  });
  return L;
}

export function rolloutsCommand(ctx: CliContext): CliResult {
  const p: ParsedArgs = ctx.args;
  const sub = p.positionals[0];
  if (!sub)
    return {
      lines: lines(
        `Usage: kubectl argo rollouts <command> [--context=...]\nCommands: ${ROLLOUTS_SUBCOMMANDS.join(', ')}`,
      ),
    };
  const envRes = resolveEnv(ctx.world, p);
  if (!envRes.ok) return fail(envRes.error);
  const env = envRes.env;
  // `get rollout X`, `promote X`, `promote rollout/X`
  const nameArg = (sub === 'get' || sub === 'list' ? p.positionals[2] : p.positionals[1])?.replace(
    /^rollouts?\//,
    '',
  );
  switch (sub) {
    case 'list': {
      const ros = Object.values(ctx.world.clusters[env].workloads).filter(
        (w) => w.kind === 'Rollout' && w.rollout,
      );
      if (ros.length === 0) return { lines: [out(`No Rollouts found in ${env}.`)] };
      return {
        lines: ros.map((w) => out(`${w.name}   ${w.rollout?.phase ?? ''}   BlueGreen   ${w.tag}`)),
      };
    }
    case 'get':
    case 'status': {
      const name = sub === 'status' ? p.positionals[1] : nameArg;
      const r = findRollout(ctx.world, env, name);
      if (!r.ok) return r.res;
      if (sub === 'status')
        return {
          lines: [
            out(
              r.wl.rollout?.phase === 'Paused'
                ? 'Paused - BlueGreenPause'
                : (r.wl.rollout?.phase ?? ''),
            ),
          ],
        };
      return { lines: rolloutTree(ctx.world, r.wl).map(out) };
    }
    case 'promote':
    case 'abort':
    case 'retry': {
      const name = sub === 'retry' && p.positionals[1] === 'rollout' ? p.positionals[2] : nameArg;
      const r = findRollout(ctx.world, env, name);
      if (!r.ok) return r.res;
      const type =
        sub === 'promote'
          ? 'rollouts/promote'
          : sub === 'abort'
            ? 'rollouts/abort'
            : 'rollouts/retry';
      return { lines: [], actions: [{ type, env, name: r.wl.name }] };
    }
    case 'set': {
      if (p.positionals[1] !== 'image')
        return fail(
          'error: usage: kubectl argo rollouts set image <rollout> <container>=<image>:<tag>',
        );
      const r = findRollout(ctx.world, env, p.positionals[2]);
      if (!r.ok) return r.res;
      const tag = p.positionals[3]?.split('=')[1]?.split(':').pop();
      if (!tag) return fail('error: expected <container>=<image>:<tag>');
      return {
        lines: [],
        actions: [{ type: 'kube/setImage', env, name: r.wl.name, tag }],
        quietActions: true,
        after: () => [out(`rollout "${r.wl.name}" image updated`)],
      };
    }
    case 'undo': {
      const r = findRollout(ctx.world, env, nameArg);
      if (!r.ok) return r.res;
      return {
        lines: [],
        actions: [{ type: 'kube/rolloutUndo', env, name: r.wl.name }],
        quietActions: true,
        after: () => [out(`rollout '${r.wl.name}' undo`)],
      };
    }
  }
  const s = suggest(sub, ROLLOUTS_SUBCOMMANDS);
  return fail(
    `Error: unknown command "${sub}" for "kubectl-argo-rollouts"${s ? `\nDid you mean "${s}"?` : ''}`,
  );
}
