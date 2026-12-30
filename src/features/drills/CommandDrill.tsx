import { CheckCircle2, Play } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { execute } from '../../cli/execute';
import type { Line } from '../../cli/types';
import { ConnectedHintLadder } from '../../components/hints/HintLadder';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { cn } from '../../lib/cn';
import {
  buildDrillWorld,
  fillPlaceholders,
  gradeCommand,
  subjectPod,
  type Drill,
} from '../../sim/drills/commandDrill';
import { useProgressStore } from '../../store/progressStore';
import { useIsHardcore } from '../../store/settingsStore';

type Attempt = {
  cmd: string;
  verdict: 'accepted' | 'wrong' | 'unknown';
  why?: string;
  lines: Line[];
};

const TONE: Record<string, string> = {
  muted: 'text-slate-400',
  ok: 'text-emerald-300',
  warn: 'text-amber-300',
  err: 'text-rose-300',
};

/** Guided Command Logic (task 17.3, R9). Runs real CLI handlers against a drill World. */
export function CommandDrill({ drill }: { drill: Drill }) {
  const world = useMemo(() => buildDrillWorld(drill), [drill]);
  const pod = useMemo(() => subjectPod(drill, world), [drill, world]);
  const hardcore = useIsHardcore();
  const recordDrill = useProgressStore((s) => s.recordDrill);
  const prior = useProgressStore((s) => s.drillResults[drill.id]);
  const [input, setInput] = useState('');
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [mistakes, setMistakes] = useState(0);
  const [solved, setSolved] = useState(false);

  const run = (e?: FormEvent) => {
    e?.preventDefault();
    const cmd = input.trim();
    if (!cmd) return;
    const grade = gradeCommand(drill, cmd, world);
    const lines = execute(world, cmd).lines;
    setAttempt({
      cmd,
      verdict: grade.kind,
      ...(grade.kind === 'wrong' ? { why: grade.why } : {}),
      lines,
    });
    if (grade.kind === 'accepted') {
      if (!solved) recordDrill(drill.id, true, mistakes);
      setSolved(true);
    } else {
      setMistakes((m) => m + 1);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Goal</h3>
          <p className="text-sm text-slate-100">{drill.goal}</p>
          {pod && <p className="mt-1 font-mono text-xs text-slate-400">Subject pod: {pod}</p>}
          <p className="mt-1 text-xs text-slate-400">
            Context: {drill.context}
            {prior?.correct && ' · solved before'}
          </p>
        </section>
        {!hardcore && (
          <section aria-label="Command chips">
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Candidates
            </h3>
            <div className="flex flex-wrap gap-1.5">
              {drill.chips.map((c) => {
                const filled = fillPlaceholders(c, pod);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setInput(filled)}
                    className="min-h-11 max-w-full break-all rounded-md bg-slate-800 px-2 text-left font-mono text-[11px] text-cyan-200 ring-1 ring-inset ring-slate-700 hover:bg-slate-700"
                  >
                    {filled}
                  </button>
                );
              })}
            </div>
          </section>
        )}
        <form onSubmit={run} className="flex flex-col gap-2 sm:flex-row">
          <label htmlFor={`drill-${drill.id}`} className="sr-only">
            Command
          </label>
          <input
            id={`drill-${drill.id}`}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Type a command"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            className="min-h-11 min-w-0 flex-1 rounded-lg bg-slate-950 px-3 font-mono text-xs text-slate-100 ring-1 ring-inset ring-slate-700"
          />
          <Button type="submit" variant="primary" disabled={!input.trim()}>
            <Play size={16} aria-hidden /> Run
          </Button>
        </form>
      </Card>
      {attempt && (
        <Card className="space-y-3">
          <p
            role="status"
            className={cn(
              'text-sm font-semibold',
              attempt.verdict === 'accepted' ? 'text-emerald-300' : 'text-amber-300',
            )}
          >
            {attempt.verdict === 'accepted' ? (
              <>
                <CheckCircle2 size={16} className="mr-1 inline" aria-hidden />
                That answers the goal.
              </>
            ) : attempt.verdict === 'wrong' ? (
              `Not this one: ${attempt.why ?? ''}`
            ) : (
              "That command runs, but it doesn't answer this goal. Read its output, then think about which tool shows the missing fact."
            )}
          </p>
          <pre
            aria-label="Command output"
            className="max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-slate-950 p-3 font-mono text-xs leading-5 ring-1 ring-slate-800 sm:whitespace-pre"
          >
            <span className="text-cyan-300">$ {attempt.cmd}</span>
            {'\n'}
            {attempt.lines.map((l, i) => (
              <span key={i} className={TONE[l.tone ?? ''] ?? 'text-slate-100'}>
                {l.text}
                {'\n'}
              </span>
            ))}
          </pre>
          {attempt.verdict === 'accepted' && (
            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-400">
                How to read it
              </h3>
              <p className="text-sm text-slate-200">{drill.readOutput}</p>
            </section>
          )}
        </Card>
      )}
      <Card>
        <ConnectedHintLadder
          itemId={`drill:${drill.id}`}
          hints={{
            ...drill.hints,
            l3: {
              ...drill.hints.l3,
              ...(drill.hints.l3.command
                ? { command: fillPlaceholders(drill.hints.l3.command, pod) }
                : {}),
            },
          }}
        />
      </Card>
    </div>
  );
}
