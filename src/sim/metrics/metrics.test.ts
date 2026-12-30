import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld, mutate } from '../../../tests/helpers/sim';
import { dbLatencyMs } from './data';
import { computeEdge, globMatch, imageHitRatio, wafFpRate } from './edge';
import { effectiveRetentionDays, tsdbSizeGb } from './obs';
import { originP99Ms, s3FetchMs, timeoutFraction, traefikLatencyMs } from './origin';
import { budgetConsumedPerTick, burnRate, FAST_BURN_THRESHOLD } from './slo';

describe('CDN cache model', () => {
  const edge = baseWorld().edge;
  const traffic = baseWorld().traffic;

  it('baseline hit ratio is about 89%', () => {
    expect(imageHitRatio(edge)).toBeCloseTo(0.892, 3);
    expect(computeEdge(edge, traffic).hitPct).toBeCloseTo(89.2, 1);
  });

  it('all query strings plus Vary: User-Agent plus the dev crawler give about 14% (R19.1)', () => {
    const bad = {
      ...edge,
      cacheKeyQuery: 'all' as const,
      varyHandling: 'honor-all' as const,
      imgproxyRule: { ...edge.imgproxyRule, normalizeKey: false },
    };
    const wafBlock = {
      ...bad,
      wafRules: bad.wafRules.map((r) =>
        r.id === 'sqli-generic-942' ? { ...r, mode: 'block' as const } : r,
      ),
    };
    const r = computeEdge(wafBlock, { ...traffic, crawler: { ...traffic.crawler, active: true } });
    expect(r.hitPct).toBeGreaterThan(13);
    expect(r.hitPct).toBeLessThan(15);
    expect(r.wafFalsePositiveRps).toBeCloseTo(60, 0);
    expect(r.retryRps).toBeCloseTo(90, 0);
  });

  it('normalizing the /imgproxy key restores ~89% even with the crawler, since its query strings are ignored', () => {
    const fixed = { ...edge, cacheKeyQuery: 'all' as const, varyHandling: 'honor-all' as const };
    const r = computeEdge(fixed, { ...traffic, crawler: { ...traffic.crawler, active: true } });
    expect(r.hitPct).toBeCloseTo(89.2, 0);
  });

  it('DNS-only bypasses the CDN and the WAF', () => {
    const r = computeEdge({ ...edge, dnsMode: 'dns-only' }, traffic);
    expect(r.hitPct).toBe(0);
    expect(r.imgOriginRps).toBe(traffic.imgRps);
  });

  it('bot management blocks the crawler at the edge', () => {
    const r = computeEdge(
      { ...edge, botManagement: true },
      { ...traffic, crawler: { ...traffic.crawler, active: true } },
    );
    expect(r.botBlockedRps).toBe(150);
  });

  it('WAF rules honor path scope, mode, and exceptions', () => {
    expect(globMatch('/imgproxy/*', '/imgproxy/w_640/a.jpg')).toBe(true);
    expect(globMatch('/imgproxy/*', '/api/v1')).toBe(false);
    const block = edge.wafRules.map((r) => ({ ...r, mode: 'block' as const }));
    expect(wafFpRate({ ...edge, wafRules: block }, '/imgproxy/x')).toBeCloseTo(0.06, 5);
    expect(wafFpRate({ ...edge, wafRules: block }, '/api/v1/x')).toBe(0);
    expect(wafFpRate(edge, '/imgproxy/x')).toBe(0);
    const excepted = block.map((r) => ({ ...r, pathExceptions: ['/imgproxy/*'] }));
    expect(wafFpRate({ ...edge, wafRules: excepted }, '/imgproxy/x')).toBe(0);
  });
});

describe('origin model', () => {
  it('Traefik latency rises monotonically with utilization', () => {
    const rhos = [0, 0.2, 0.5, 0.8, 0.9, 0.95, 1, 1.5, 2];
    const lat = rhos.map(traefikLatencyMs);
    for (let i = 1; i < lat.length; i++) expect(lat[i]).toBeGreaterThan(lat[i - 1] ?? 0);
    expect(traefikLatencyMs(0.2)).toBeCloseTo(5, 0);
  });

  it('S3 fetch latency grows with request rate', () => {
    expect(s3FetchMs(0)).toBe(150);
    expect(s3FetchMs(100)).toBeLessThan(200);
    expect(s3FetchMs(1000)).toBe(2550);
    expect(s3FetchMs(5000)).toBe(2550);
  });

  it('p99 includes the image miss path only when misses are a real share', () => {
    const base = { traefikMs: 5, appMs: 45, rho: 0.2, imgMs: 1000 };
    expect(originP99Ms({ ...base, imgShare: 0 })).toBeLessThan(100);
    expect(originP99Ms({ ...base, imgShare: 0.2 })).toBeGreaterThan(1000);
  });

  it('timeouts are negligible far below the 10 s origin timeout and real above it', () => {
    expect(timeoutFraction(300, 10)).toBeLessThan(1e-20);
    expect(timeoutFraction(10_000, 10)).toBeCloseTo(0.01, 5);
    expect(timeoutFraction(15_000, 10)).toBeGreaterThan(0.04);
    expect(timeoutFraction(0, 10)).toBe(0);
  });
});

describe('SLO math (R14.4)', () => {
  it('burn rate = error rate / (1 - SLO)', () => {
    expect(burnRate(0.001, 0.999)).toBeCloseTo(1, 6);
    expect(burnRate(0.0144, 0.999)).toBeCloseTo(FAST_BURN_THRESHOLD, 6);
  });

  it('a 1x burn consumes the budget over exactly the window', () => {
    const perTick = budgetConsumedPerTick(0.001, 0.999);
    const ticksPerWindow = (30 * 24 * 3600) / 120;
    expect(perTick * ticksPerWindow).toBeCloseTo(1, 6);
  });
});

describe('data and observability models', () => {
  it('query latency grows with dead tuples', () => {
    expect(dbLatencyMs(0)).toBe(4);
    expect(dbLatencyMs(0.3)).toBeGreaterThan(dbLatencyMs(0.1));
  });

  it('retention is the smaller of the time cap and what the size cap allows', () => {
    const p = baseWorld().obs.prometheus;
    expect(effectiveRetentionDays(p)).toBe(30);
    expect(effectiveRetentionDays(p, 2_000_000)).toBeCloseTo(3.33, 2);
    expect(tsdbSizeGb(p, 2_000_000)).toBe(10);
  });
});

describe('end-to-end metrics', () => {
  it('Mission 3 conditions produce a 504 storm that the two fixes clear', () => {
    let w = act(baseWorld(), { type: 'fault/set', id: 'cache-key-explosion', on: true });
    w = act(w, { type: 'fault/set', id: 'traefik-single-replica', on: true });
    w = act(w, { type: 'edge/wafRule', id: 'sqli-generic-942', mode: 'block' });
    w = mutate(w, (d) => {
      d.traffic.crawler.active = true;
    });
    w = advance(w, 6);
    expect(w.metrics.edge.hitPct).toBeLessThan(16);
    expect(w.metrics.edge.rate504Pct).toBeGreaterThan(1);
    expect(w.metrics.env.prod.p99Ms).toBeGreaterThan(9000);
    expect(w.metrics.env.prod.s3FetchMs).toBeGreaterThan(2000);
    expect(w.metrics.slo.burnRate).toBeGreaterThan(FAST_BURN_THRESHOLD);

    w = act(w, { type: 'edge/update', patch: { imgproxyRule: { normalizeKey: true } } });
    w = act(w, { type: 'fault/set', id: 'traefik-single-replica', on: false });
    w = act(w, { type: 'edge/wafRule', id: 'sqli-generic-942', mode: 'log' });
    w = advance(w, 5);
    expect(w.metrics.edge.hitPct).toBeGreaterThan(85);
    expect(w.metrics.edge.rate504Pct).toBeLessThan(1);
    expect(w.metrics.env.prod.p99Ms).toBeLessThan(800);
    expect(w.metrics.env.prod.traefikReady).toBeGreaterThanOrEqual(2);
  });

  it('error budget burns while errors are high', () => {
    let w = act(baseWorld(), { type: 'fault/set', id: 'cache-key-explosion', on: true });
    w = act(w, { type: 'fault/set', id: 'traefik-single-replica', on: true });
    const before = advance(w, 2).metrics.slo.budgetRemainingPct;
    const after = advance(w, 30).metrics.slo.budgetRemainingPct;
    expect(after).toBeLessThan(before);
  });
});
