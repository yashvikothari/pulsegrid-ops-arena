import { CheckCircle2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { ConnectedHintLadder } from '../../components/hints/HintLadder';
import { Card } from '../../components/ui/Card';
import { Tabs } from '../../components/ui/Tabs';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { cn } from '../../lib/cn';
import { clickHop, hopBoard } from '../../sim/drills/tracer';
import { useProgressStore } from '../../store/progressStore';
import type { TracerScenario } from '../../types/content';

/** Request Flow Tracer (task 17.1, R7). */
export function TracerDrill({ scenario }: { scenario: TracerScenario }) {
  const board = useMemo(() => hopBoard(scenario), [scenario]);
  const [variant, setVariant] = useState(scenario.variants[0]?.id ?? '');
  const [traced, setTraced] = useState<Record<string, number>>({});
  const [mistakes, setMistakes] = useState(0);
  const [feedback, setFeedback] = useState<{ hop: string; text: string } | null>(null);
  const [recorded, setRecorded] = useState(false);
  const recordDrill = useProgressStore((s) => s.recordDrill);
  const reduced = useReducedMotion();

  const v = scenario.variants.find((x) => x.id === variant) ?? scenario.variants[0];
  if (!v) return null;
  const n = traced[v.id] ?? 0;
  const allDone = scenario.variants.every((x) => (traced[x.id] ?? 0) >= x.path.length);

  const click = (hop: string) => {
    const r = clickHop(scenario, v.id, n, hop);
    if (r.kind === 'ignored') return;
    if (r.kind === 'wrong') {
      setMistakes((m) => m + 1);
      setFeedback({ hop, text: r.feedback });
      return;
    }
    setFeedback(null);
    const next = { ...traced, [v.id]: n + 1 };
    setTraced(next);
    const complete = scenario.variants.every((x) => (next[x.id] ?? 0) >= x.path.length);
    if (complete && !recorded) {
      recordDrill(scenario.id, true, mistakes);
      setRecorded(true);
    } else if (r.done) {
      const nextVariant = scenario.variants.find((x) => (next[x.id] ?? 0) < x.path.length);
      if (nextVariant) setVariant(nextVariant.id);
    }
  };

  const path = (
    <div className="space-y-4">
      <section aria-label="Traced path">
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Path so far
        </h3>
        {n === 0 ? (
          <p className="text-sm text-slate-400">Click the first hop the request reaches.</p>
        ) : (
          <ol className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center">
            {v.path.slice(0, n).map((h, i) => (
              <li
                key={`${h}-${i}`}
                className={cn(
                  'rounded-lg bg-cyan-950/60 px-3 py-1.5 text-sm text-cyan-100 ring-1 ring-cyan-800',
                  !reduced && i === n - 1 && 'animate-pulse',
                )}
              >
                <span className="mr-1 text-xs text-cyan-400">{i + 1}.</span>
                {scenario.hops[h]?.label}
              </li>
            ))}
          </ol>
        )}
      </section>
      {n >= v.path.length ? (
        <section aria-label="Path explained" className="space-y-1">
          <p className="flex items-center gap-1 text-sm font-semibold text-emerald-300">
            <CheckCircle2 size={16} aria-hidden /> {v.label} path complete
          </p>
          <ol className="list-inside list-decimal space-y-1 text-sm text-slate-300">
            {v.path.map((h, i) => (
              <li key={`${h}-${i}`}>
                <span className="font-semibold text-slate-100">{scenario.hops[h]?.label}:</span>{' '}
                {scenario.hops[h]?.explain}
              </li>
            ))}
          </ol>
        </section>
      ) : (
        <section aria-label="Hop board">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Next hop?
          </h3>
          <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
            {board.map((h) => {
              const used = v.path.slice(0, n).includes(h);
              return (
                <button
                  key={h}
                  type="button"
                  disabled={used}
                  onClick={() => click(h)}
                  className={cn(
                    'min-h-11 rounded-lg px-2 py-2 text-sm ring-1 ring-inset',
                    used
                      ? 'text-slate-600 ring-slate-800'
                      : feedback?.hop === h
                        ? 'bg-rose-950/50 text-rose-100 ring-rose-700'
                        : 'text-slate-100 ring-slate-700 hover:bg-slate-800',
                  )}
                >
                  {scenario.hops[h]?.label}
                </button>
              );
            })}
          </div>
        </section>
      )}
      {feedback && (
        <p
          role="alert"
          className="rounded-lg bg-rose-950/40 p-3 text-sm text-rose-100 ring-1 ring-rose-800"
        >
          {feedback.text}
        </p>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <p className="text-sm text-slate-200">{scenario.request}</p>
        <p className="text-xs text-slate-400">
          Mistakes: {mistakes}
          {scenario.variants.length > 1 && ' · Trace every variant to finish.'}
        </p>
        {scenario.variants.length > 1 ? (
          <Tabs
            label="Variants"
            value={v.id}
            onChange={(id) => {
              setVariant(id);
              setFeedback(null);
            }}
            items={scenario.variants.map((x) => ({
              id: x.id,
              label: `${x.label}${(traced[x.id] ?? 0) >= x.path.length ? ' ✓' : ''}`,
              content: path,
            }))}
          />
        ) : (
          path
        )}
        {allDone && (
          <p
            role="status"
            className="rounded-lg bg-emerald-950/40 p-3 text-sm text-emerald-200 ring-1 ring-emerald-800"
          >
            Scenario complete with {mistakes} mistake{mistakes === 1 ? '' : 's'}.
          </p>
        )}
      </Card>
      <Card>
        <ConnectedHintLadder itemId={`drill:${scenario.id}`} hints={scenario.hints} />
      </Card>
    </div>
  );
}
