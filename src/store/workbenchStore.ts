/**
 * UI-only coordination between the map and the workbench tabs (not persisted).
 * The map asks for a tab and an optional focus; the tab reads and clears it.
 */
import { create } from 'zustand';
import type { Line } from '../cli/types';
import type { EnvId, WorkloadName } from '../sim/world/types';

export const WORKBENCH_TABS = ['terminal', 'argocd', 'grafana', 'config'] as const;
export type WorkbenchTab = (typeof WORKBENCH_TABS)[number];

export interface WorkbenchFocus {
  /** Text placed in the terminal input (not run). */
  terminalInput?: string;
  grafana?: { env: EnvId; service: WorkloadName };
  argocdEnv?: EnvId | 'all';
  configSection?: 'edge' | 'gitops';
}

export const TERMINAL_MAX_LINES = 500;

export const WELCOME_LINES: Line[] = [
  { text: 'PulseGrid ops terminal. Everything here is simulated in your browser.', tone: 'muted' },
  { text: 'Type help for commands. Tab completes, Up and Down browse history.', tone: 'muted' },
];

interface WorkbenchState {
  focus: WorkbenchFocus;
  terminalLines: Line[];
  /** Which live screen owns the scrollback ('sandbox' or 'mission:<id>'). */
  terminalScope: string | null;
  /** Clears scrollback and focus when moving to a different live screen. */
  enterScope: (scope: string) => void;
  appendTerminal: (lines: Line[]) => void;
  clearTerminal: () => void;
  setFocus: (f: WorkbenchFocus) => void;
  consumeTerminalInput: () => string | undefined;
}

export const useWorkbenchStore = create<WorkbenchState>()((set, get) => ({
  focus: {},
  terminalLines: WELCOME_LINES,
  terminalScope: null,
  enterScope: (scope) =>
    set((s) =>
      s.terminalScope === scope
        ? s
        : { terminalScope: scope, terminalLines: WELCOME_LINES, focus: {} },
    ),
  appendTerminal: (lines) =>
    set((s) => ({ terminalLines: [...s.terminalLines, ...lines].slice(-TERMINAL_MAX_LINES) })),
  clearTerminal: () => set({ terminalLines: [] }),
  setFocus: (f) => set((s) => ({ focus: { ...s.focus, ...f } })),
  consumeTerminalInput: () => {
    const v = get().focus.terminalInput;
    if (v !== undefined) set((s) => ({ focus: { ...s.focus, terminalInput: undefined } }));
    return v;
  },
}));
