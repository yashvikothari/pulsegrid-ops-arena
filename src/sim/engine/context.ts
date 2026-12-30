import type { Rng } from './rng';

/** Per-tick scratch data passed between stages. Never persisted. */
export interface TickContext {
  rng: Rng;
  /** `${env}/${workload}` → CPU throttle fraction (0..1). */
  throttle: Map<string, number>;
  /** `${env}/${workload}` → OOM kills this tick. */
  oomKills: Map<string, number>;
}
