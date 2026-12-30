import { AlertTriangle, CheckCircle2, Circle } from 'lucide-react';
import { useState } from 'react';
import { HintLadder } from '../../components/hints/HintLadder';
import { Card } from '../../components/ui/Card';
import type { Mission } from '../../data/missions';
import { STREAK_TICKS } from '../../sim/mission/runtime';
import type { RevealedTier } from '../../store/schema';
import { useIsHardcore } from '../../store/settingsStore';
import { useSimStore } from '../../store/simStore';

/** Live objectives with per-objective hints and anti-pattern flags (R16.4, R5). */
export function ObjectivesPanel({ def }: { def: Mission }) {
  const runtime = useSimStore((s) => s.world.mission);
  const dispatch = useSimStore((s) => s.dispatch);
  const hardcore = useIsHardcore();
  const [openHints, setOpenHints] = useState<string | null>(null);
  if (!runtime) return null;
  const flags = def.antiPatterns.filter((a) => runtime.antiPatterns[a.id] !== undefined);
  const metCount = def.objectives.filter(
    (o) => (runtime.streaks[o.id] ?? 0) >= STREAK_TICKS,
  ).length;
  return (
    <Card className="space-y-3">
      <header className="flex items-baseline justify-between">
        <h2 className="text-sm font-semibold text-slate-100">Objectives</h2>
        <p className="text-xs text-slate-400">
          {metCount}/{def.objectives.length} met
        </p>
      </header>
      <ol className="space-y-2">
        {def.objectives.map((o) => {
          const streak = Math.min(STREAK_TICKS, runtime.streaks[o.id] ?? 0);
          const met = streak >= STREAK_TICKS;
          const revealed = (runtime.hintsUsed[o.id] ?? 0) as RevealedTier;
          return (
            <li key={o.id} className="rounded-lg bg-slate-950/50 p-2 ring-1 ring-slate-800">
              <div className="flex items-start gap-2">
                {met ? (
                  <CheckCircle2
                    size={18}
                    className="mt-0.5 shrink-0 text-emerald-400"
                    aria-hidden
                  />
                ) : (
                  <Circle size={18} className="mt-0.5 shrink-0 text-slate-500" aria-hidden />
                )}
                <div className="flex-1">
                  <p className="text-sm text-slate-100">{o.label}</p>
                  <p className={met ? 'text-xs text-emerald-300' : 'text-xs text-slate-400'}>
                    {met
                      ? 'Met'
                      : streak > 0
                        ? `Holding ${streak}/${STREAK_TICKS} ticks`
                        : 'Pending'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-expanded={openHints === o.id}
                  onClick={() => setOpenHints(openHints === o.id ? null : o.id)}
                  className="min-h-11 rounded-lg px-2 text-xs text-amber-300 hover:bg-slate-800"
                >
                  Hints{revealed > 0 ? ` (${revealed}/3)` : ''}
                </button>
              </div>
              {openHints === o.id && (
                <HintLadder
                  className="mt-2"
                  hints={o.hints}
                  revealed={revealed}
                  hardcore={hardcore}
                  onReveal={(tier) =>
                    dispatch({ type: 'mission/revealHint', objectiveId: o.id, tier })
                  }
                />
              )}
            </li>
          );
        })}
      </ol>
      {flags.length > 0 && (
        <section aria-label="Flags" className="space-y-1">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-amber-300">Flagged</h3>
          {flags.map((a) => (
            <p key={a.id} className="flex gap-2 text-xs text-amber-200">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden />
              <span>
                <span className="font-semibold">{a.label}.</span> {a.why}
              </span>
            </p>
          ))}
        </section>
      )}
      <p className="text-[11px] text-slate-500">
        Level 3 hints cost an S rank. Anti-patterns are flagged as you go.
      </p>
    </Card>
  );
}
