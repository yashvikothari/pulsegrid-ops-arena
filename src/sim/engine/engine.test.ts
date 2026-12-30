import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld, mutate } from '../../../tests/helpers/sim';
import { initialWorld } from '../world/initialWorld';
import { worldSchema } from '../world/schema';
import { RingBuffer } from './history';
import { createRng } from './rng';
import { runStages, tick, TICK_STAGES } from './tick';

describe('tick pipeline (R10.2)', () => {
  it('runs stages in the fixed order', () => {
    expect(TICK_STAGES.map((s) => s.name)).toEqual([
      'faults',
      'argocd',
      'rollouts',
      'kube',
      'jobs',
      'metrics',
      'mission',
      'events',
    ]);
  });

  it('runs every stage once per tick and advances the tick', () => {
    const calls: string[] = [];
    const stages = TICK_STAGES.map((s) => ({ name: s.name, run: () => calls.push(s.name) }));
    const w = tick(baseWorld(), stages);
    expect(w.tick).toBe(baseWorld().tick + 1);
    expect(calls).toEqual(TICK_STAGES.map((s) => s.name));
  });

  it('applies faults before metrics in the same tick', () => {
    const w = advance(act(baseWorld(), { type: 'fault/set', id: 'cache-key-explosion', on: true }));
    expect(w.metrics.edge.hitPct).toBeLessThan(20);
  });

  it('runStages does not advance the tick', () => {
    const w = mutate(baseWorld(), (d) => runStages(d));
    expect(w.tick).toBe(baseWorld().tick);
  });
});

describe('determinism (R10.3)', () => {
  it('same seed and actions give the same World', () => {
    const run = () => {
      let w = initialWorld(7);
      w = act(w, { type: 'fault/set', id: 'stage-mem-overcommit', on: true });
      return advance(w, 8);
    };
    expect(run()).toEqual(run());
  });

  it('different seeds give different pod names', () => {
    const a = initialWorld(1).clusters.prod.workloads['pulse-api'].pods[0]?.name;
    const b = initialWorld(2).clusters.prod.workloads['pulse-api'].pods[0]?.name;
    expect(a).not.toBe(b);
  });

  it('the RNG is reproducible from its state', () => {
    const r = createRng(99);
    r.next();
    const copy = createRng(r.state);
    expect([r.next(), r.next()]).toEqual([copy.next(), copy.next()]);
    expect(r.int(10)).toBeGreaterThanOrEqual(0);
  });
});

describe('baseline World', () => {
  it('validates against the World schema', () => {
    expect(worldSchema.safeParse(advance(baseWorld(), 2)).success).toBe(true);
  });

  it('starts healthy: all pods ready, all apps Synced and Healthy, low error rate', () => {
    const w = advance(baseWorld(), 3);
    for (const env of ['dev', 'stage', 'prod'] as const) {
      const pods = Object.values(w.clusters[env].workloads).flatMap((x) => x.pods);
      expect(pods.every((p) => p.ready)).toBe(true);
      expect(pods.reduce((s, p) => s + p.restarts, 0)).toBe(0);
    }
    expect(
      Object.values(w.argo.apps).every((a) => a.sync === 'Synced' && a.health === 'Healthy'),
    ).toBe(true);
    expect(w.metrics.edge.hitPct).toBeGreaterThan(85);
    expect(w.metrics.env.prod.p99Ms).toBeLessThan(500);
    expect(w.metrics.env.prod.rate5xxPct).toBeLessThan(0.5);
    expect(w.metrics.slo.burnRate).toBeLessThan(1);
  });

  it('uses only synthetic addresses for nodes and pods', () => {
    const w = baseWorld();
    for (const env of ['dev', 'stage', 'prod'] as const) {
      for (const n of w.clusters[env].nodes) expect(n.ip).toMatch(/^10\.50\.[0-7]\./);
      for (const wl of Object.values(w.clusters[env].workloads))
        for (const p of wl.pods) expect(p.ip).toMatch(/^10\.50\.[0-7]\./);
    }
  });
});

describe('RingBuffer (R10.4)', () => {
  it('keeps the newest items in order', () => {
    const rb = new RingBuffer<number>(3);
    [1, 2, 3, 4, 5].forEach((n) => rb.push(n));
    expect(rb.toArray()).toEqual([3, 4, 5]);
    expect(rb.last(2)).toEqual([4, 5]);
    expect(rb.length).toBe(3);
    rb.clear();
    expect(rb.toArray()).toEqual([]);
  });

  it('defaults to 150 points (5 minutes at 2 s)', () => {
    const rb = new RingBuffer<number>();
    for (let i = 0; i < 200; i++) rb.push(i);
    expect(rb.length).toBe(150);
    expect(rb.toArray()[0]).toBe(50);
  });
});
