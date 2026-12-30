/** SLO math (R14.4, design.md §8.3). */

/** Each 2 s tick counts as 120 simulated seconds against the SLO window. */
export const SIM_SECONDS_PER_TICK = 120;
export const SLO_WINDOW_SEC = 30 * 24 * 3600;
export const FAST_BURN_THRESHOLD = 14.4;

export function burnRate(errorRate: number, target: number): number {
  return errorRate / (1 - target);
}

/** Fraction of the total error budget consumed during one tick at `errorRate`. */
export function budgetConsumedPerTick(errorRate: number, target: number): number {
  return (errorRate * SIM_SECONDS_PER_TICK) / (SLO_WINDOW_SEC * (1 - target));
}
