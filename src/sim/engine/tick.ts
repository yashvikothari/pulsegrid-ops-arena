/**
 * The tick pipeline (R10.2, design.md §8.2). Stages run in a fixed order on an immer draft.
 */
import { produce } from 'immer';
import { argocdStage, refreshAppHealth } from '../controllers/argocd';
import { kubeStage } from '../controllers/kubeStage';
import { rolloutsStage } from '../controllers/rollouts';
import { faultsStage } from '../faults/registry';
import { metricsStage } from '../metrics';
import { ACTION_LOG_MAX, EVENTS_MAX } from '../world/events';
import type { World } from '../world/types';
import type { TickContext } from './context';
import { createRng } from './rng';

export interface Stage {
  name: string;
  run(w: World, ctx: TickContext): void;
}

/** Mission objectives and anti-patterns plug in here (task group 14). */
const missionHooks: ((w: World) => void)[] = [];
export function registerMissionHook(hook: (w: World) => void): () => void {
  missionHooks.push(hook);
  return () => {
    const i = missionHooks.indexOf(hook);
    if (i >= 0) missionHooks.splice(i, 1);
  };
}

export const TICK_STAGES: readonly Stage[] = [
  { name: 'faults', run: faultsStage },
  { name: 'argocd', run: (w) => argocdStage(w) },
  { name: 'rollouts', run: (w) => rolloutsStage(w) },
  { name: 'kube', run: kubeStage },
  { name: 'metrics', run: metricsStage },
  { name: 'mission', run: (w) => missionHooks.forEach((h) => h(w)) },
  {
    name: 'events',
    run: (w) => {
      // App health reflects this tick's rollouts and pods, not last tick's.
      refreshAppHealth(w);
      if (w.events.length > EVENTS_MAX) w.events.splice(0, w.events.length - EVENTS_MAX);
      if (w.actionLog.length > ACTION_LOG_MAX)
        w.actionLog.splice(0, w.actionLog.length - ACTION_LOG_MAX);
    },
  },
];

/** Runs every stage on a draft without advancing the tick. */
export function runStages(draft: World, stages: readonly Stage[] = TICK_STAGES): void {
  const rng = createRng(draft.rngState);
  const ctx: TickContext = { rng, throttle: new Map(), oomKills: new Map() };
  for (const s of stages) s.run(draft, ctx);
  draft.rngState = rng.state;
}

/** Advances the World by one tick. Pure: returns a new World. */
export function tick(world: World, stages: readonly Stage[] = TICK_STAGES): World {
  return produce(world, (draft) => {
    draft.tick += 1;
    runStages(draft, stages);
  });
}
