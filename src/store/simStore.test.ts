import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { worldSchema } from '../sim/world/schema';
import { isLoopActive, resetSimForTests, SIM_KEY, TICK_MS, useSimStore } from './simStore';

const s = () => useSimStore.getState();

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useFakeTimers();
  resetSimForTests();
  setVisibility('visible');
});

afterEach(() => {
  s().stop();
  vi.useRealTimers();
});

describe('simulation loop (R10.1, R10.5)', () => {
  it('ticks every 2000 ms and keeps history', () => {
    s().start();
    vi.advanceTimersByTime(TICK_MS * 3);
    expect(s().world.tick).toBe(3);
    expect(s().history).toHaveLength(3);
    expect(s().history.at(-1)?.tick).toBe(3);
  });

  it('uses a single interval even when start is called twice', () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    s().start();
    s().start();
    expect(spy).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(TICK_MS);
    expect(s().world.tick).toBe(1);
    spy.mockRestore();
  });

  it('stop pauses ticks (and therefore the MTTR clock)', () => {
    s().start();
    vi.advanceTimersByTime(TICK_MS * 2);
    s().stop();
    vi.advanceTimersByTime(TICK_MS * 10);
    expect(s().world.tick).toBe(2);
    expect(s().running).toBe(false);
    s().start();
    vi.advanceTimersByTime(TICK_MS);
    expect(s().world.tick).toBe(3);
  });

  it('reset restores a fresh World and clears history', () => {
    s().start();
    vi.advanceTimersByTime(TICK_MS * 2);
    s().reset();
    expect(s().world.tick).toBe(0);
    expect(s().history).toEqual([]);
    expect(s().running).toBe(true);
    vi.advanceTimersByTime(TICK_MS);
    expect(s().world.tick).toBe(1);
  });

  it('auto-pauses while the tab is hidden (R10.6)', () => {
    s().start();
    vi.advanceTimersByTime(TICK_MS);
    setVisibility('hidden');
    expect(isLoopActive()).toBe(false);
    vi.advanceTimersByTime(TICK_MS * 5);
    expect(s().world.tick).toBe(1);
    setVisibility('visible');
    vi.advanceTimersByTime(TICK_MS);
    expect(s().world.tick).toBe(2);
  });
});

describe('ArgoCD sync timer (R13.5)', () => {
  it('completes a sync 3 s after it starts', () => {
    s().start();
    expect(s().dispatch({ type: 'argo/sync', app: 'pulse-web-stage' }).ok).toBe(true);
    vi.advanceTimersByTime(2999);
    expect(s().world.argo.apps['pulse-web-stage']?.sync).toBe('Syncing');
    vi.advanceTimersByTime(1);
    expect(s().world.argo.apps['pulse-web-stage']?.sync).toBe('Synced');
  });

  it('pauses with the loop and resumes with the remaining time', () => {
    s().start();
    s().dispatch({ type: 'argo/sync', app: 'pulse-web-stage' });
    vi.advanceTimersByTime(1000);
    s().stop();
    vi.advanceTimersByTime(10_000);
    expect(s().world.argo.apps['pulse-web-stage']?.sync).toBe('Syncing');
    s().start();
    vi.advanceTimersByTime(1999);
    expect(s().world.argo.apps['pulse-web-stage']?.sync).toBe('Syncing');
    vi.advanceTimersByTime(1);
    expect(s().world.argo.apps['pulse-web-stage']?.sync).toBe('Synced');
  });

  it('schedules syncs started by auto-sync inside a tick', () => {
    s().start();
    s().dispatch(
      { type: 'fault/set', id: 'traefik-single-replica', on: true },
      { source: 'sandbox' },
    );
    vi.advanceTimersByTime(TICK_MS);
    expect(s().world.argo.apps['traefik-prod']?.sync).toBe('Syncing');
    vi.advanceTimersByTime(3000);
    expect(s().world.clusters.prod.workloads.traefik.replicas).toBe(1);
  });
});

describe('persistence (R4.2)', () => {
  it('persists the World without history', () => {
    s().start();
    vi.advanceTimersByTime(TICK_MS * 2);
    const raw = JSON.parse(window.localStorage.getItem(SIM_KEY) ?? '{}') as {
      state?: Record<string, unknown>;
    };
    expect(Object.keys(raw.state ?? {})).toEqual(['world']);
    expect(worldSchema.safeParse(raw.state?.['world']).success).toBe(true);
  });

  it('dispatch returns errors without changing the World', () => {
    const before = s().world;
    const r = s().dispatch({ type: 'kube/deletePod', env: 'prod', pod: 'nope' });
    expect(r.ok).toBe(false);
    expect(s().world).toBe(before);
  });
});
