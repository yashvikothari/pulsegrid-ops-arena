import { ClipboardCopy, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { cn } from '../../lib/cn';
import { formatClock, postmortemMarkdown, type Postmortem } from '../../sim/mission/scoring';

const RANK_STYLE = {
  S: 'text-amber-300 ring-amber-500',
  A: 'text-emerald-300 ring-emerald-600',
  B: 'text-slate-200 ring-slate-500',
} as const;

/** SRE postmortem card (R20.2, R20.5). */
export function PostmortemCard({ pm, onRetry }: { pm: Postmortem; onRetry: () => void }) {
  const [copied, setCopied] = useState<'ok' | 'fallback' | null>(null);
  const md = postmortemMarkdown(pm);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(md);
      setCopied('ok');
    } catch {
      setCopied('fallback');
    }
  };
  return (
    <Card className="space-y-4" aria-label="Postmortem">
      <header className="flex flex-wrap items-center gap-4">
        <div
          className={cn(
            'flex h-16 w-16 items-center justify-center rounded-2xl text-3xl font-black ring-2',
            RANK_STYLE[pm.rank],
          )}
          aria-label={`Rank ${pm.rank}`}
        >
          {pm.rank}
        </div>
        <div className="flex-1">
          <h2 className="text-lg font-semibold text-slate-50">Postmortem: {pm.title}</h2>
          <p className="text-sm text-slate-300">
            MTTR <span className="font-mono">{formatClock(pm.mttrSec)}</span> (par{' '}
            {formatClock(pm.parSec)}) · checkpoint {pm.checkpointCorrect ? 'correct' : 'incorrect'}{' '}
            · hints L1 {pm.hints.l1}, L2 {pm.hints.l2}, L3 {pm.hints.l3}
          </p>
        </div>
      </header>
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Root cause</h3>
        <p className="text-sm text-slate-200">{pm.rootCause}</p>
      </section>
      <div className="grid gap-4 md:grid-cols-2">
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Contributing factors
          </h3>
          <ul className="list-inside list-disc text-sm text-slate-200">
            {pm.contributing.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
          {pm.credits.length > 0 && (
            <p className="mt-2 text-xs text-emerald-300">Extra credit: {pm.credits.join('; ')}</p>
          )}
        </section>
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Anti-patterns
          </h3>
          <ul className="space-y-1 text-sm">
            {pm.antiPatternsCommitted.map((a) => (
              <li key={a.label} className="text-amber-200">
                ✕ {a.label}
              </li>
            ))}
            {pm.antiPatternsAvoided.map((a) => (
              <li key={a} className="text-emerald-200">
                ✓ Avoided: {a}
              </li>
            ))}
          </ul>
        </section>
      </div>
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Timeline</h3>
        <ol className="space-y-0.5 font-mono text-xs">
          {pm.timeline.length === 0 && <li className="text-slate-400">No actions recorded.</li>}
          {pm.timeline.map((t, i) => (
            <li
              key={i}
              className={
                t.kind === 'flag'
                  ? 'text-amber-300'
                  : t.kind === 'objective'
                    ? 'text-emerald-300'
                    : 'text-slate-300'
              }
            >
              <span className="text-slate-500">{t.at}</span> {t.text}
            </li>
          ))}
        </ol>
      </section>
      <section>
        <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Lessons</h3>
        <ul className="list-inside list-disc text-sm text-slate-200">
          {pm.lessons.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void copy()}>
          <ClipboardCopy size={16} aria-hidden /> Copy as Markdown
        </Button>
        <Button onClick={onRetry}>
          <RotateCcw size={16} aria-hidden /> Play again
        </Button>
        <Link
          to="/missions"
          className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm text-cyan-300 hover:bg-slate-800"
        >
          Back to missions
        </Link>
      </div>
      {copied === 'ok' && (
        <p role="status" className="text-xs text-emerald-300">
          Copied to clipboard.
        </p>
      )}
      {copied === 'fallback' && (
        <textarea
          readOnly
          aria-label="Postmortem Markdown"
          value={md}
          rows={10}
          className="w-full rounded-lg bg-slate-950 p-2 font-mono text-xs text-slate-200"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
    </Card>
  );
}
