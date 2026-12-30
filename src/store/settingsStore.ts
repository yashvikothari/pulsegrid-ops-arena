import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { safeStorage } from './safeStorage';
import { SCHEMA_VERSION, type Difficulty, type SettingsData } from './schema';

export const SETTINGS_KEY = 'pg-settings';

export const defaultSettings: SettingsData = {
  difficulty: 'practice',
  reducedMotion: false,
  lastRoute: '/lab',
};

interface SettingsState extends SettingsData {
  setDifficulty: (d: Difficulty) => void;
  setReducedMotion: (on: boolean) => void;
  setLastRoute: (path: string) => void;
  replace: (data: SettingsData) => void;
  reset: () => void;
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...defaultSettings,
      setDifficulty: (difficulty) => set({ difficulty }),
      setReducedMotion: (reducedMotion) => set({ reducedMotion }),
      setLastRoute: (lastRoute) => set({ lastRoute }),
      replace: (data) => set({ ...data }),
      reset: () => set({ ...defaultSettings }),
    }),
    {
      name: SETTINGS_KEY,
      version: SCHEMA_VERSION,
      storage: createJSONStorage(() => safeStorage),
      partialize: ({ difficulty, reducedMotion, lastRoute }): SettingsData => ({
        difficulty,
        reducedMotion,
        lastRoute,
      }),
      // v1 is the first version. Future versions add migration steps here.
      migrate: (persisted) => ({ ...defaultSettings, ...(persisted as Partial<SettingsData>) }),
    },
  ),
);

export function selectSettingsData(s: SettingsData): SettingsData {
  return { difficulty: s.difficulty, reducedMotion: s.reducedMotion, lastRoute: s.lastRoute };
}

export const useIsHardcore = () => useSettingsStore((s) => s.difficulty === 'hardcore');
