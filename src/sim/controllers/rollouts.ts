/**
 * Argo Rollouts Blue-Green controller (design.md §8.2b, R17.5, R17.6).
 * A template change creates a preview ReplicaSet. With autoPromotionEnabled=false the rollout
 * pauses (BlueGreenPause) until someone promotes it.
 */
import { pushEvent } from '../world/events';
import type { EnvId, Workload, World } from '../world/types';
import type { Pod } from '../world/types';

/** Ready now, including pods whose startup finishes this tick (the kube stage runs later). */
function readyCount(wl: Workload, hash: string, tick: number): number {
  return wl.pods.filter(
    (p: Pod) => p.rsHash === hash && (p.ready || (p.node !== null && tick >= p.readyAtTick)),
  ).length;
}

export function rolloutsStage(w: World): void {
  for (const env of Object.keys(w.clusters) as EnvId[]) {
    for (const wl of Object.values(w.clusters[env].workloads)) {
      if (wl.kind === 'Rollout' && wl.rollout) reconcileRollout(w, env, wl);
    }
  }
}

function reconcileRollout(w: World, env: EnvId, wl: Workload): void {
  const ro = wl.rollout;
  if (!ro) return;
  const desired = wl.currentRs;
  const obj = `rollout/${wl.name}`;
  if (desired === ro.activeRs) {
    if (ro.previewRs) {
      pushEvent(w, {
        level: 'info',
        source: 'rollouts',
        env,
        reason: 'PreviewScaledDown',
        object: obj,
        message: `Template matches the active ReplicaSet again. Preview ${ro.previewRs} scaled down.`,
      });
      ro.previewRs = undefined;
    }
    ro.abortedRs = undefined;
    const ready = readyCount(wl, ro.activeRs, w.tick) >= wl.replicas;
    ro.phase = ready ? 'Healthy' : 'Progressing';
    ro.message = ready ? '' : 'waiting for active ReplicaSet pods';
    return;
  }
  if (ro.abortedRs === desired) {
    ro.previewRs = undefined;
    ro.phase = 'Degraded';
    ro.message = 'RolloutAborted: Rollout aborted update. Run retry to try again.';
    return;
  }
  if (ro.previewRs !== desired) {
    ro.previewRs = desired;
    ro.phase = 'Progressing';
    ro.message = 'waiting for preview ReplicaSet to become ready';
    pushEvent(w, {
      level: 'info',
      source: 'rollouts',
      env,
      reason: 'PreviewCreated',
      object: obj,
      message: `Created preview ReplicaSet ${desired} for ${wl.tag}`,
    });
    return;
  }
  const previewReady = readyCount(wl, ro.previewRs, w.tick) >= wl.replicas;
  if (!previewReady) {
    ro.phase = 'Progressing';
    ro.message = 'waiting for preview ReplicaSet to become ready';
    return;
  }
  if (ro.autoPromotionEnabled) {
    promote(w, env, wl);
    return;
  }
  if (ro.phase !== 'Paused') {
    pushEvent(w, {
      level: 'info',
      source: 'rollouts',
      env,
      reason: 'RolloutPaused',
      object: obj,
      message: 'Rollout is paused (BlueGreenPause). Promote to switch the active service.',
    });
  }
  ro.phase = 'Paused';
  ro.message = 'BlueGreenPause';
}

export type RolloutCommandResult = { ok: true; message: string } | { ok: false; error: string };

export function promote(w: World, env: EnvId, wl: Workload): RolloutCommandResult {
  const ro = wl.rollout;
  if (!ro) return { ok: false, error: `${wl.name} is not a Rollout` };
  if (!ro.previewRs) return { ok: false, error: `rollout '${wl.name}' has no preview to promote` };
  if (readyCount(wl, ro.previewRs, w.tick) < wl.replicas) {
    return { ok: false, error: `preview ReplicaSet ${ro.previewRs} is not fully ready yet` };
  }
  const prev = ro.activeRs;
  ro.activeRs = ro.previewRs;
  ro.previewRs = undefined;
  ro.phase = 'Healthy';
  ro.message = '';
  pushEvent(w, {
    level: 'info',
    source: 'rollouts',
    env,
    reason: 'RolloutPromoted',
    object: `rollout/${wl.name}`,
    message: `Active service switched from ${prev} to ${ro.activeRs}`,
  });
  return { ok: true, message: `rollout '${wl.name}' promoted` };
}

export function abort(w: World, env: EnvId, wl: Workload): RolloutCommandResult {
  const ro = wl.rollout;
  if (!ro) return { ok: false, error: `${wl.name} is not a Rollout` };
  if (wl.currentRs === ro.activeRs)
    return { ok: false, error: `rollout '${wl.name}' has no update in progress` };
  ro.abortedRs = wl.currentRs;
  ro.previewRs = undefined;
  ro.phase = 'Degraded';
  ro.message = 'RolloutAborted: Rollout aborted update. Run retry to try again.';
  pushEvent(w, {
    level: 'warn',
    source: 'rollouts',
    env,
    reason: 'RolloutAborted',
    object: `rollout/${wl.name}`,
    message: `Update to ${wl.tag} aborted. Active stays on ${ro.activeRs}.`,
  });
  return { ok: true, message: `rollout '${wl.name}' aborted` };
}

export function retry(w: World, env: EnvId, wl: Workload): RolloutCommandResult {
  const ro = wl.rollout;
  if (!ro) return { ok: false, error: `${wl.name} is not a Rollout` };
  if (!ro.abortedRs) return { ok: false, error: `rollout '${wl.name}' is not aborted` };
  ro.abortedRs = undefined;
  ro.phase = 'Progressing';
  ro.message = 'retrying update';
  pushEvent(w, {
    level: 'info',
    source: 'rollouts',
    env,
    reason: 'RolloutRetried',
    object: `rollout/${wl.name}`,
    message: 'Retrying aborted update',
  });
  return { ok: true, message: `rollout '${wl.name}' retry started` };
}
