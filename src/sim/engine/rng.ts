/**
 * Seeded PRNG (mulberry32). The state lives in World.rngState so reloads and replays are
 * deterministic (R10.3).
 */
export interface Rng {
  /** Float in [0, 1). */
  next(): number;
  /** Integer in [0, n). */
  int(n: number): number;
  /** v × (1 ± pct), uniformly. */
  jitter(v: number, pct: number): number;
  readonly state: number;
}

export function createRng(seed: number): Rng {
  let s = seed >>> 0;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (n) => Math.floor(next() * n),
    jitter: (v, pct) => v * (1 + (next() * 2 - 1) * pct),
    get state() {
      return s | 0;
    },
  };
}
