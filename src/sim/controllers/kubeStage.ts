import { ENVS } from '../../data/network';
import type { TickContext } from '../engine/context';
import type { World } from '../world/types';
import {
  applyUsage,
  enforceMemory,
  reconcileWorkload,
  schedulePending,
  updateReadiness,
} from './kube';

/** Pods, scheduling, readiness, usage (from last tick's request rates), and OOM. */
export function kubeStage(w: World, ctx: TickContext): void {
  for (const env of ENVS) {
    const c = w.clusters[env];
    for (const wl of Object.values(c.workloads)) reconcileWorkload(w, c, wl, w.tick, ctx.rng);
    schedulePending(w, c, w.tick);
    for (const wl of Object.values(c.workloads)) {
      updateReadiness(wl, w.tick);
      const rps = w.metrics.services[env][wl.name].rps;
      const { throttlePct } = applyUsage(wl, { rps }, w.tick, ctx.rng);
      ctx.throttle.set(`${env}/${wl.name}`, throttlePct);
    }
    for (const [name, n] of enforceMemory(w, c, w.tick)) ctx.oomKills.set(`${env}/${name}`, n);
  }
}
