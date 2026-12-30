/**
 * ArgoCD controller (design.md §8.2a). One instance on dev-k3s manages all three clusters.
 * Git (remoteHead) is the desired state. Auto-sync applies new revisions; selfHeal reverts
 * live drift on the next tick (R13.4). A sync takes 3 s and completes via `argo/syncComplete`.
 */
import { pushEvent } from '../world/events';
import { fileAt } from '../world/git';
import type { ArgoApp, World } from '../world/types';
import { applyDesired, desiredOf, driftOf, healthOf } from './appSource';

export { appHealth } from './health';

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
  const desired = desiredOf(w, app, revision);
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
  applyDesired(w, app, desired);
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
  for (const app of Object.values(w.argo.apps)) app.health = healthOf(w, app);
}

export function argocdStage(w: World): void {
  for (const app of Object.values(w.argo.apps)) {
    if (app.operation) {
      app.sync = 'Syncing';
      app.health = healthOf(w, app);
      continue;
    }
    const desired = desiredOf(w, app);
    if (!desired.ok) {
      app.sync = 'Unknown';
      app.lastError = desired.error;
      app.health = healthOf(w, app);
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
        app.health = healthOf(w, app);
        continue;
      } else {
        app.sync = 'OutOfSync';
        app.health = healthOf(w, app);
        continue;
      }
    }
    const items = driftOf(w, app, desired);
    if (items.length > 0 && app.autoSync && app.selfHeal) {
      applyDesired(w, app, desired);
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
    app.health = healthOf(w, app);
  }
}
