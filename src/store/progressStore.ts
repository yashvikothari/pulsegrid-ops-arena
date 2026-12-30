import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { safeStorage } from './safeStorage';
import { SCHEMA_VERSION, type ProgressData, type Rank, type RevealedTier } from './schema';

export const PROGRESS_KEY = 'pg-progress';
export const TERMINAL_HISTORY_MAX = 100;

export const emptyProgress = (): ProgressData => ({
  conceptResults: {},
  drillResults: {},
  hintUsage: {},
  missionBests: {},
  terminalHistory: [],
});

const RANK_ORDER: Record<Rank, number> = { S: 3, A: 2, B: 1 };

interface ProgressState extends ProgressData {
  recordConcept: (id: string, optionId: string, correct: boolean) => void;
  recordDrill: (id: string, correct: boolean, mistakes: number) => void;
  /** Reveals a hint tier. Tiers only unlock in order; out-of-order calls are ignored (R5.2). */
  revealHint: (itemId: string, tier: 1 | 2 | 3) => boolean;
  recordMission: (id: string, rank: Rank, mttrSec: number) => void;
  pushTerminalHistory: (line: string) => void;
  replace: (data: ProgressData) => void;
  reset: () => void;
}

export const useProgressStore = create<ProgressState>()(
  persist(
    (set, get) => ({
      ...emptyProgress(),
      recordConcept: (id, optionId, correct) =>
        set((s) => ({
          conceptResults: { ...s.conceptResults, [id]: { correct, optionId, at: Date.now() } },
        })),
      recordDrill: (id, correct, mistakes) =>
        set((s) => ({
          drillResults: { ...s.drillResults, [id]: { correct, mistakes, at: Date.now() } },
        })),
      revealHint: (itemId, tier) => {
        const current = get().hintUsage[itemId] ?? 0;
        if (tier !== current + 1) return false;
        set((s) => ({ hintUsage: { ...s.hintUsage, [itemId]: tier as RevealedTier } }));
        return true;
      },
      recordMission: (id, rank, mttrSec) =>
        set((s) => {
          const prev = s.missionBests[id];
          const best = prev
            ? {
                rank: RANK_ORDER[rank] > RANK_ORDER[prev.rank] ? rank : prev.rank,
                mttrSec: Math.min(prev.mttrSec, mttrSec),
                completedAt: Date.now(),
              }
            : { rank, mttrSec, completedAt: Date.now() };
          return { missionBests: { ...s.missionBests, [id]: best } };
        }),
      pushTerminalHistory: (line) =>
        set((s) => {
          const trimmed = line.trim();
          if (!trimmed || s.terminalHistory[s.terminalHistory.length - 1] === trimmed) return s;
          return { terminalHistory: [...s.terminalHistory, trimmed].slice(-TERMINAL_HISTORY_MAX) };
        }),
      replace: (data) => set({ ...data }),
      reset: () => set(emptyProgress()),
    }),
    {
      name: PROGRESS_KEY,
      version: SCHEMA_VERSION,
      storage: createJSONStorage(() => safeStorage),
      partialize: (s): ProgressData => selectProgressData(s),
      migrate: (persisted) => ({ ...emptyProgress(), ...(persisted as Partial<ProgressData>) }),
    },
  ),
);

export function selectProgressData(s: ProgressData): ProgressData {
  return {
    conceptResults: s.conceptResults,
    drillResults: s.drillResults,
    hintUsage: s.hintUsage,
    missionBests: s.missionBests,
    terminalHistory: s.terminalHistory,
  };
}
