import { Play } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { complete } from '../cli/complete';
import { execute } from '../cli/execute';
import type { Line, LineTone } from '../cli/types';
import { cn } from '../lib/cn';
import { terminalBus } from '../lib/terminalBus';
import { useProgressStore } from '../store/progressStore';
import { useIsHardcore } from '../store/settingsStore';
import { useSimStore } from '../store/simStore';
import { useWorkbenchStore } from '../store/workbenchStore';
import { CheatSheet } from './CheatSheet';

const TONE: Record<LineTone, string> = {
  out: 'text-slate-100',
  muted: 'text-slate-400',
  ok: 'text-emerald-300',
  warn: 'text-amber-300',
  err: 'text-rose-300',
  cmd: 'text-cyan-300',
};

/** Custom React terminal over the pure CLI engine (task 11.1, R12). */
export function Terminal({ className }: { className?: string }) {
  const context = useSimStore((s) => s.world.session.kubeContext);
  const lines = useWorkbenchStore((s) => s.terminalLines);
  const appendTerminal = useWorkbenchStore((s) => s.appendTerminal);
  const clearTerminal = useWorkbenchStore((s) => s.clearTerminal);
  const pending = useWorkbenchStore((s) => s.focus.terminalInput);
  const history = useProgressStore((s) => s.terminalHistory);
  const pushHistory = useProgressStore((s) => s.pushTerminalHistory);
  const hardcore = useIsHardcore();
  const [input, setInput] = useState('');
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const draft = useRef('');
  const inputRef = useRef<HTMLInputElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const prompt = `oncall@pulsegrid (${context}) $`;

  const paste = useCallback((cmd: string) => {
    setInput(cmd);
    setHistoryIndex(null);
    inputRef.current?.focus();
  }, []);

  useEffect(() => terminalBus.register(paste), [paste]);

  useEffect(() => {
    if (pending === undefined) return;
    const cmd = useWorkbenchStore.getState().consumeTerminalInput();
    if (cmd !== undefined) paste(cmd);
  }, [pending, paste]);

  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  const run = () => {
    const line = input;
    const echo: Line = { text: `${prompt} ${line}`, tone: 'cmd' };
    setInput('');
    setHistoryIndex(null);
    if (!line.trim()) {
      appendTerminal([echo]);
      return;
    }
    const sim = useSimStore.getState();
    const result = execute(sim.world, line, { history });
    pushHistory(line);
    if (result.world !== sim.world) sim.setWorld(result.world);
    if (result.clear) clearTerminal();
    else appendTerminal([echo, ...result.lines]);
  };

  const recall = (dir: -1 | 1) => {
    if (history.length === 0) return;
    if (historyIndex === null) {
      if (dir === 1) return;
      draft.current = input;
      const i = history.length - 1;
      setHistoryIndex(i);
      setInput(history[i] ?? '');
      return;
    }
    const next = historyIndex + dir;
    if (next >= history.length) {
      setHistoryIndex(null);
      setInput(draft.current);
    } else if (next >= 0) {
      setHistoryIndex(next);
      setInput(history[next] ?? '');
    }
  };

  const tab = () => {
    const c = complete(useSimStore.getState().world, input);
    setInput(c.line);
    if (c.options.length > 1)
      appendTerminal([
        { text: `${prompt} ${input}`, tone: 'cmd' },
        { text: c.options.join('   '), tone: 'muted' },
      ]);
  };

  const interrupt = () => {
    appendTerminal([{ text: `${prompt} ${input}^C`, tone: 'cmd' }]);
    setInput('');
    setHistoryIndex(null);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      run();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      recall(-1);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      recall(1);
    } else if (e.key === 'Tab') {
      e.preventDefault();
      tab();
    } else if (e.ctrlKey && (e.key === 'l' || e.key === 'L')) {
      e.preventDefault();
      clearTerminal();
    } else if (
      e.ctrlKey &&
      (e.key === 'c' || e.key === 'C') &&
      !window.getSelection()?.toString()
    ) {
      e.preventDefault();
      interrupt();
    }
  };

  const keyChip =
    'min-h-11 min-w-11 rounded-md bg-slate-800 px-3 font-mono text-xs text-slate-200 ring-1 ring-inset ring-slate-700 active:bg-slate-700';

  return (
    <div className={cn('flex min-h-0 w-full min-w-0 max-w-full flex-col gap-2', className)}>
      {!hardcore && <CheatSheet onPick={paste} />}
      <div
        className="flex min-h-[18rem] w-full min-w-0 flex-1 flex-col overflow-hidden rounded-lg bg-slate-950 ring-1 ring-slate-800"
        onClick={() => inputRef.current?.focus()}
      >
        <div
          ref={logRef}
          role="log"
          aria-live="polite"
          aria-label="Terminal output"
          className="min-w-0 flex-1 overflow-x-auto overflow-y-auto px-3 py-3 font-mono text-xs leading-5"
        >
          {lines.map((l, i) => (
            <div
              key={i}
              data-line
              className={cn(
                'whitespace-pre-wrap break-words sm:whitespace-pre sm:break-normal',
                TONE[l.tone ?? 'out'],
              )}
            >
              {l.text || '\u00a0'}
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 border-t border-slate-800 px-3 py-1 sm:flex-nowrap sm:py-0">
          <label
            htmlFor="pg-terminal-input"
            className="max-w-full shrink-0 break-all pt-1 font-mono text-xs text-cyan-300 sm:pt-0"
          >
            {prompt}
          </label>
          <input
            id="pg-terminal-input"
            ref={inputRef}
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setHistoryIndex(null);
            }}
            onKeyDown={onKeyDown}
            autoComplete="off"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-label="Terminal command"
            className="min-h-11 w-0 min-w-0 flex-1 basis-40 bg-transparent font-mono text-xs text-slate-100 outline-none"
          />
          <button
            type="button"
            onClick={() => {
              run();
              inputRef.current?.focus();
            }}
            disabled={!input.trim()}
            aria-label="Run command"
            className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-xs font-semibold text-cyan-300 hover:bg-slate-800 disabled:text-slate-600"
          >
            <Play size={14} aria-hidden /> Run
          </button>
        </div>
      </div>
      <div className="flex gap-1.5 overflow-x-auto md:hidden" aria-label="Terminal keys">
        <button type="button" className={keyChip} onClick={tab}>
          Tab
        </button>
        <button
          type="button"
          className={keyChip}
          onClick={() => recall(-1)}
          aria-label="Previous command"
        >
          ↑
        </button>
        <button
          type="button"
          className={keyChip}
          onClick={() => recall(1)}
          aria-label="Next command"
        >
          ↓
        </button>
        <button type="button" className={keyChip} onClick={interrupt}>
          Ctrl+C
        </button>
      </div>
    </div>
  );
}
