import type { ArgoApp, Workload } from '../world/types';
import { readyPods } from './kube';

/** Health of a Deployment or Rollout as ArgoCD reports it. */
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
