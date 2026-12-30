import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld } from '../../tests/helpers/sim';
import type { World } from '../sim/world/types';
import { FAULT_IDS, type FaultId } from '../types/content';
import { FAULTS } from './faults';

/** The metric each fault must move, and in which direction. */
const SIGNAL: Record<FaultId, { read: (w: World) => number; dir: 'up' | 'down'; ticks: number }> = {
  'cache-key-explosion': { read: (w) => w.metrics.edge.hitPct, dir: 'down', ticks: 2 },
  'nat-gateway-detached': { read: (w) => w.metrics.egressErrorRps, dir: 'up', ticks: 2 },
  'traefik-single-replica': { read: (w) => w.metrics.env.prod.p99Ms, dir: 'up', ticks: 2 },
  'stage-mem-overcommit': {
    read: (w) => w.metrics.services.stage['media-worker'].memMi,
    dir: 'up',
    ticks: 2,
  },
  'postgres-autovacuum-off': { read: (w) => w.metrics.data.maxDeadRatio, dir: 'up', ticks: 2 },
  'prometheus-cardinality': { read: (w) => w.metrics.obs.series, dir: 'up', ticks: 2 },
};

describe('fault catalogue (R21.1)', () => {
  it('defines exactly the six faults with mechanism text and affected nodes', () => {
    expect(FAULTS.map((f) => f.id).sort()).toEqual([...FAULT_IDS].sort());
    for (const f of FAULTS) {
      expect(f.mechanism.length).toBeGreaterThan(80);
      expect(f.affects.nodes.length).toBeGreaterThan(0);
      expect(f.affects.metrics.length).toBeGreaterThan(0);
    }
  });
});

describe('fault effects (R21.2)', () => {
  const base = advance(baseWorld(), 2);
  for (const id of FAULT_IDS) {
    it(`${id} changes its signal within 2 ticks`, () => {
      const s = SIGNAL[id];
      const w = advance(act(base, { type: 'fault/set', id, on: true }), s.ticks);
      const before = s.read(advance(base, s.ticks));
      const after = s.read(w);
      if (s.dir === 'up') expect(after).toBeGreaterThan(before * 1.05);
      else expect(after).toBeLessThan(before * 0.95);
    });
  }
});

describe('stacking and revert (R21.3)', () => {
  it('runs all six faults together without errors', () => {
    let w = baseWorld();
    for (const id of FAULT_IDS) w = act(w, { type: 'fault/set', id, on: true });
    w = advance(w, 15);
    expect(Object.keys(w.faults).sort()).toEqual([...FAULT_IDS].sort());
    expect(Number.isFinite(w.metrics.env.prod.p99Ms)).toBe(true);
    expect(w.metrics.edge.hitPct).toBeLessThan(20);
    expect(w.metrics.env.prod.traefikReady).toBe(1);
  });

  it('reverting every fault returns the platform to baseline', () => {
    let w = baseWorld();
    for (const id of FAULT_IDS) w = act(w, { type: 'fault/set', id, on: true });
    w = advance(w, 10);
    for (const id of FAULT_IDS) w = act(w, { type: 'fault/set', id, on: false });
    w = advance(w, 40);
    expect(w.faults).toEqual({});
    expect(w.edge.cacheKeyQuery).toBe(baseWorld().edge.cacheKeyQuery);
    expect(w.network.natAttached).toBe(true);
    expect(w.clusters.prod.workloads.traefik.replicas).toBe(3);
    expect(w.clusters.stage.workloads['media-worker'].replicas).toBe(2);
    expect(w.metrics.edge.hitPct).toBeGreaterThan(85);
    expect(w.metrics.env.prod.p99Ms).toBeLessThan(500);
    expect(w.metrics.egressErrorRps).toBe(0);
    expect(w.metrics.obs.retentionDays).toBe(30);
    expect(Object.values(w.argo.apps).every((a) => a.sync === 'Synced')).toBe(true);
  });

  it('GitOps-managed faults are committed, so selfHeal keeps them in place', () => {
    const w = advance(
      act(baseWorld(), { type: 'fault/set', id: 'traefik-single-replica', on: true }),
      3,
    );
    expect(w.git.commits.at(-1)?.message).toContain('traefik');
    expect(w.clusters.prod.workloads.traefik.replicas).toBe(1);
  });
});
