/**
 * ArgoCD controller (design.md §8.2a). One instance on dev-k3s manages all three clusters.
 * Git (remoteHead) is the desired state. Auto-sync applies new revisions; selfHeal reverts
 * live drift on the next tick (R13.4). A sync takes 3 s and completes via `argo/syncComplete`.
 */
import { pushEvent } from '../world/events';
import { fileAt } from '../world/git';
import { desiredFor } from '../world/selectors';
import type { ArgoApp, Workload, World } from '../world/types';
import { applyValues, computeDrift, liveValues } from './apply';
import { readyPods } from './kube';

export const SYNC_DURATION_MS = 3000;

export function startSync(w: World, app: ArgoApp, revision: string): void {
  app.operation = { revision, startedTick: w.tick };
  app.sync = 'Syncing';
  pushEvent(w, {
    level: 'info',
    source: 'argocd',
    env: app.env,
    reason: 'OperationStarted',
    object: `application/${app.name}`,
    message: `Sync to ${revision} started`,
  });
}

/** Finishes a running sync: applies the revision to the cluster. */
export function completeSync(w: World, appName: string): boolean {
  const app = w.argo.apps[appName];
  if (!app?.operation) return false;
  const revision = app.operation.revision;
  const desired = desiredFor(w, appName, revision);
  app.operation = undefined;
  if (!desired.ok) {
    app.sync = 'Unknown';
    app.lastError = desired.error;
    pushEvent(w, {
      level: 'error',
      source: 'argocd',
      env: app.env,
      reason: 'SyncFailed',
      object: `application/${app.name}`,
      message: desired.error,
    });
    return true;
  }
  applyValues(w.clusters[app.env], app.workload, desired.values, w.tick);
  app.syncedRevision = revision;
  app.sync = 'Synced';
  app.lastError = undefined;
  const nextId = (app.history[app.history.length - 1]?.id ?? 0) + 1;
  app.history.push({ id: nextId, revision, tick: w.tick });
  if (app.history.length > 20) app.history.splice(0, app.history.length - 20);
  pushEvent(w, {
    level: 'info',
    source: 'argocd',
    env: app.env,
    reason: 'OperationCompleted',
    object: `application/${app.name}`,
    message: `Sync succeeded to ${revision}`,
  });
  return true;
}

/** Completes every running sync immediately. Used by headless replays and tests. */
export function completeAllSyncs(w: World): void {
  for (const name of Object.keys(w.argo.apps))
    if (w.argo.apps[name]?.operation) completeSync(w, name);
}

export function appHealth(wl: Workload): ArgoApp['health'] {
  if (wl.replicas === 0) return 'Healthy';
  if (wl.kind === 'Rollout' && wl.rollout) {
    if (wl.rollout.phase === 'Paused') return 'Suspended';
    if (wl.rollout.phase === 'Degraded') return 'Degraded';
    if (wl.rollout.phase === 'Progressing') return 'Progressing';
    return readyPods(wl, wl.rollout.activeRs).length >= wl.replicas ? 'Healthy' : 'Degraded';
  }
  const current = wl.pods.filter((p) => p.rsHash === wl.currentRs);
  const ready = current.filter((p) => p.ready).length;
  const crash = wl.pods.some((p) => p.phase === 'CrashLoopBackOff');
  const stuckPending = current.some((p) => !p.node);
  if (ready >= wl.replicas && wl.pods.length === wl.replicas) return 'Healthy';
  if (crash || stuckPending) return 'Degraded';
  const restarting = current.some((p) => !p.ready && p.restarts > 0);
  return restarting ? 'Degraded' : 'Progressing';
}

/**
 * Called right after a push moves origin/main. Apps whose file changed react immediately:
 * auto-sync apps start syncing, manual apps show OutOfSync (R15.5).
 */
export function onRemoteAdvanced(w: World, from: string): void {
  const to = w.git.remoteHead;
  for (const app of Object.values(w.argo.apps)) {
    if (app.operation) continue;
    if (fileAt(w.git, from, app.path) === fileAt(w.git, to, app.path)) continue;
    if (app.autoSync) startSync(w, app, to);
    else app.sync = 'OutOfSync';
  }
}

/** Recomputes app health from the latest workload state (run at the end of each tick). */
export function refreshAppHealth(w: World): void {
  for (const app of Object.values(w.argo.apps))
    app.health = appHealth(w.clusters[app.env].workloads[app.workload]);
}

export function argocdStage(w: World): void {
  for (const app of Object.values(w.argo.apps)) {
    const c = w.clusters[app.env];
    const wl = c.workloads[app.workload];
    if (app.operation) {
      app.sync = 'Syncing';
      app.health = appHealth(wl);
      continue;
    }
    const desired = desiredFor(w, app.name);
    if (!desired.ok) {
      app.sync = 'Unknown';
      app.lastError = desired.error;
      app.health = appHealth(wl);
      continue;
    }
    app.lastError = undefined;
    const head = w.git.remoteHead;
    if (app.syncedRevision !== head) {
      const same = fileAt(w.git, app.syncedRevision, app.path) === fileAt(w.git, head, app.path);
      if (same) {
        app.syncedRevision = head;
      } else if (app.autoSync) {
        startSync(w, app, head);
        app.health = appHealth(wl);
        continue;
      } else {
        app.sync = 'OutOfSync';
        app.health = appHealth(wl);
        continue;
      }
    }
    const items = computeDrift(desired.values, liveValues(c, app.workload));
    if (items.length > 0 && app.autoSync && app.selfHeal) {
      applyValues(c, app.workload, desired.values, w.tick);
      pushEvent(w, {
        level: 'warn',
        source: 'argocd',
        env: app.env,
        reason: 'SelfHeal',
        object: `application/${app.name}`,
        message: `selfHeal reverted drift: ${items.map((d) => `${d.field} ${d.live} → ${d.desired}`).join(', ')}`,
      });
      app.sync = 'Synced';
    } else {
      app.sync = items.length > 0 ? 'OutOfSync' : 'Synced';
    }
    app.health = appHealth(wl);
  }
}
