/** Prometheus cardinality and retention model (design.md §8.3). */
import type { World } from '../world/types';

export const MAX_SERIES = 2_200_000;

export function effectiveRetentionDays(p: World['obs']['prometheus'], series = p.series): number {
  const bySize = (p.sizeCapGb * 1e9) / (series * p.bytesPerSeriesPerDay);
  return Math.min(p.timeCapDays, bySize);
}

export function tsdbSizeGb(p: World['obs']['prometheus'], series = p.series): number {
  return Math.min(p.sizeCapGb, (series * p.bytesPerSeriesPerDay * p.timeCapDays) / 1e9);
}

export function advanceSeries(p: World['obs']['prometheus']): void {
  if (p.cardinalityLeak) p.series = Math.min(MAX_SERIES, p.series * 1.08);
  else p.series = p.series + (p.baselineSeries - p.series) * 0.15;
}
