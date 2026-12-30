/**
 * Simulation store and loop (task group 8, design.md §8.1, §14).
 * One setInterval drives the World every 2000 ms. ArgoCD syncs complete on their own 3 s
 * timers, which pause and resume with the loop. The World is persisted; history is not.
 */
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { SYNC_DURATION_MS } from '../sim/controllers/argocd';
import { reduce } from '../sim/actions/reducer';
import type { Action, ActionMeta, ActionResult } from '../sim/actions/types';
import { RingBuffer } from '../sim/engine/history';
import { tick } from '../sim/engine/tick';
import { getMission } from '../data/missions';
import { createMissionWorld } from '../sim/mission/setup';
import { initialWorld } from '../sim/world/initialWorld';
import { worldSchema, WORLD_VERSION } from '../sim/world/schema';
import type { MetricSnapshot, World } from '../sim/world/types';
import { safeStorage } from './safeStorage';

export const SIM_KEY = 'pg-sim';
export const TICK_MS = 2000;

export interface SimState {
  world: World;
  /** Oldest first, at most 150 snapshots. Memory only. */
  history: MetricSnapshot[];
  running: boolean;
  dispatch: (action: Action, meta?: ActionMeta) => ActionResult;
  /** Replaces the World (for example after a CLI command produced a new one). */
  setWorld: (world: World) => void;
  tickOnce: () => void;
  start: () => void;
  stop: () => void;
  reset: (seed?: number) => void;
  /** Stops the loop and loads a fresh World for the mission, waiting at the briefing. */
  startMission: (id: string, seed?: number) => boolean;
  /** Leaves any mission: the sandbox always runs on a non-mission World. */
  enterSandbox: () => void;
}

const randomSeed = () => Math.floor(Math.random() * 2_147_483_647);

const ring = new RingBuffer<MetricSnapshot>();
let intervalId: ReturnType<typeof setInterval> | null = null;
/** Paused because the tab is hidden (resume when visible). */
let hiddenPause = false;
let visibilityBound = false;

interface SyncTimer {
  handle: ReturnType<typeof setTimeout> | null;
  dueAt: number;
  remaining: number;
}
const syncTimers = new Map<string, SyncTimer>();

export const useSimStore = create<SimState>()(
  persist(
    (set, get) => {
      const fireSync = (app: string) => {
        syncTimers.delete(app);
        const { world } = get();
        if (!world.argo.apps[app]?.operation) return;
        const out = reduce(world, { type: 'argo/syncComplete', app }, { source: 'system' });
        commit(out.world);
      };

      /** Keeps one timer per running sync, armed only while the loop runs. */
      const reconcileSyncTimers = (world: World) => {
        const running = get().running;
        for (const [app, t] of syncTimers) {
          if (!world.argo.apps[app]?.operation) {
            if (t.handle) clearTimeout(t.handle);
            syncTimers.delete(app);
          }
        }
        for (const app of Object.values(world.argo.apps)) {
          if (!app.operation || syncTimers.has(app.name)) continue;
          const t: SyncTimer = { handle: null, dueAt: 0, remaining: SYNC_DURATION_MS };
          syncTimers.set(app.name, t);
          if (running) arm(app.name, t);
        }
      };

      const arm = (app: string, t: SyncTimer) => {
        t.dueAt = Date.now() + t.remaining;
        t.handle = setTimeout(() => fireSync(app), t.remaining);
      };

      const commit = (world: World) => {
        set({ world });
        reconcileSyncTimers(world);
      };

      const startLoop = () => {
        if (intervalId !== null) return;
        intervalId = setInterval(() => get().tickOnce(), TICK_MS);
        for (const [app, t] of syncTimers) if (!t.handle) arm(app, t);
      };

      const stopLoop = () => {
        if (intervalId !== null) clearInterval(intervalId);
        intervalId = null;
        for (const t of syncTimers.values()) {
          if (t.handle) {
            clearTimeout(t.handle);
            t.handle = null;
            t.remaining = Math.max(0, t.dueAt - Date.now());
          }
        }
      };

      const clearAll = () => {
        stopLoop();
        for (const t of syncTimers.values()) if (t.handle) clearTimeout(t.handle);
        syncTimers.clear();
        ring.clear();
      };

      const bindVisibility = () => {
        if (visibilityBound || typeof document === 'undefined') return;
        visibilityBound = true;
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'hidden') {
            if (get().running) {
              hiddenPause = true;
              stopLoop();
            }
          } else if (hiddenPause) {
            hiddenPause = false;
            if (get().running) startLoop();
          }
        });
      };

      return {
        world: initialWorld(),
        history: [],
        running: false,
        dispatch: (action, meta = { source: 'ui' }) => {
          const out = reduce(get().world, action, meta);
          if (out.result.ok) commit(out.world);
          return out.result;
        },
        setWorld: (world) => commit(world),
        tickOnce: () => {
          const next = tick(get().world);
          ring.push(next.metrics);
          set({ world: next, history: ring.toArray() });
          reconcileSyncTimers(next);
        },
        start: () => {
          bindVisibility();
          if (get().running && intervalId !== null) return;
          set({ running: true });
          if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
            hiddenPause = true;
            return;
          }
          startLoop();
        },
        stop: () => {
          hiddenPause = false;
          stopLoop();
          set({ running: false });
        },
        reset: (seed) => {
          const wasRunning = get().running;
          clearAll();
          set({ world: initialWorld(seed), history: [], running: false });
          if (wasRunning) get().start();
        },
        startMission: (id, seed) => {
          const def = getMission(id);
          if (!def) return false;
          clearAll();
          const { world, snapshots } = createMissionWorld(def, seed ?? randomSeed());
          for (const snap of snapshots) ring.push(snap);
          set({ world, history: ring.toArray(), running: false });
          return true;
        },
        enterSandbox: () => {
          if (!get().world.mission) return;
          const wasRunning = get().running;
          clearAll();
          set({ world: initialWorld(), history: [], running: false });
          if (wasRunning) get().start();
        },
      };
    },
    {
      name: SIM_KEY,
      version: WORLD_VERSION,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s) => ({ world: s.world }),
      // Validate the snapshot. Anything unexpected falls back to a fresh World (R4.2).
      merge: (persisted, current) => {
        const parsed = worldSchema.safeParse((persisted as { world?: unknown } | undefined)?.world);
        return parsed.success ? { ...current, world: parsed.data } : current;
      },
      migrate: () => ({}),
    },
  ),
);

/** Test helper: stops timers and restores a fresh World. */
export function resetSimForTests(seed?: number): void {
  const s = useSimStore.getState();
  s.stop();
  s.reset(seed);
  hiddenPause = false;
}

export function isLoopActive(): boolean {
  return intervalId !== null;
}
