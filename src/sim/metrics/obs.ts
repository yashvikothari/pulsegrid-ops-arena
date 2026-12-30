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

/** Steady-state series: the baseline plus every metric family that is not dropped. */
export function targetSeries(p: World['obs']['prometheus']): number {
  return (
    p.baselineSeries +
    p.families.filter((f) => !p.dropMetrics.includes(f.name)).reduce((s, f) => s + f.series, 0)
  );
}

export function advanceSeries(p: World['obs']['prometheus']): void {
  if (p.cardinalityLeak) p.series = Math.min(MAX_SERIES, p.series * 1.08);
  else p.series = p.series + (targetSeries(p) - p.series) * 0.15;
}

/** Seconds a 30-day range query over the SLO series takes; Grafana's timeout is 30 s. */
export const SLO_QUERY_TIMEOUT_SEC = 30;
export function sloQuerySec(series: number): number {
  return series / 60_000;
}

/**
 * The SLO dashboard scales sampled OK spans back up by 1 / sampling_baseline. If the rule's
 * baseline is larger than the fraction the gateway really keeps, OK traffic is undercounted and
 * errors look bigger by baseline / keep.
 */
export function samplingDistortion(baseline: number, keepPct: number): number {
  const keep = keepPct / 100;
  return keep > 0 ? baseline / keep : 1;
}

/** Number of pods sending OTLP. Environments whose node IPs the Obs-VM firewall rejects. */
export const OTLP_PORT = 4317;
