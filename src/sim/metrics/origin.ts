/** Origin queueing, S3 fetch latency, and timeout models (design.md §8.3). */

/** Traefik latency: M/M/1-style queueing, plus a steep backlog term once overloaded. */
export function traefikLatencyMs(rho: number): number {
  const r = Math.max(0, rho);
  return 4 / (1 - Math.min(r, 0.95)) + Math.max(0, r - 0.95) * 3000;
}

/** S3 GET latency grows with request rate (connection pool and per-prefix throttling). */
export function s3FetchMs(s3Rps: number): number {
  return 150 + 2400 * Math.min(1, (Math.max(0, s3Rps) / 1000) ** 2);
}

export interface P99Input {
  traefikMs: number;
  appMs: number;
  rho: number;
  /** Share of origin requests that are image cache misses. */
  imgShare: number;
  /** Latency of an image miss: img-proxy plus the S3 fetch. */
  imgMs: number;
}

export function originP99Ms(i: P99Input): number {
  const r = Math.min(1, Math.max(0, i.rho));
  return (i.traefikMs + i.appMs) * (1 + 3 * r * r) + (i.imgShare > 0.01 ? i.imgMs : 0);
}

/**
 * Fraction of requests slower than the CDN origin timeout, assuming an exponential tail whose
 * p99 is `p99Ms` (P(X > t) = exp(-ln(100) · t / p99)).
 */
export function timeoutFraction(p99Ms: number, timeoutSec: number): number {
  if (p99Ms <= 0) return 0;
  return Math.exp((-Math.log(100) * timeoutSec * 1000) / p99Ms);
}
