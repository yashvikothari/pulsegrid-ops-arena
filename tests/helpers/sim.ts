import { produce } from 'immer';
import { reduce } from '../../src/sim/actions/reducer';
import type { Action } from '../../src/sim/actions/types';
import { completeAllSyncs } from '../../src/sim/controllers/argocd';
import { tick } from '../../src/sim/engine/tick';
import { initialWorld } from '../../src/sim/world/initialWorld';
import type { World } from '../../src/sim/world/types';

let cached: World | undefined;
/** A shared baseline World (immutable, so it is safe to reuse). */
export function baseWorld(): World {
  cached ??= initialWorld(42);
  return cached;
}

/** Ticks `n` times, completing ArgoCD syncs after each tick (as the 3 s timer would). */
export function advance(w: World, n = 1): World {
  let out = w;
  for (let i = 0; i < n; i++) out = produce(tick(out), (d) => completeAllSyncs(d));
  return out;
}

/** Applies an action and fails the test if it was rejected. */
export function act(w: World, a: Action): World {
  const r = reduce(w, a, { source: 'ui' });
  if (!r.result.ok) throw new Error(`action ${a.type} failed: ${r.result.error}`);
  return r.world;
}

export function mutate(w: World, fn: (d: World) => void): World {
  return produce(w, fn);
}
