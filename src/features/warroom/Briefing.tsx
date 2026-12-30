import { Siren } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import type { Mission } from '../../data/missions';
import { formatClock } from '../../sim/mission/scoring';
import { useIsHardcore } from '../../store/settingsStore';

/** Shown before the clock starts (R16.3). */
export function Briefing({
  def,
  onStart,
  onClose,
}: {
  def: Mission;
  onStart: () => void;
  onClose: () => void;
}) {
  const hardcore = useIsHardcore();
  return (
    <Modal
      open
      onClose={onClose}
      title={`Mission ${def.number}: ${def.title}`}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-slate-400">
            Par {formatClock(def.parMttrSec)} ·{' '}
            {hardcore
              ? 'Hardcore: no cheat-sheet, no Level 3 hints'
              : 'Practice: cheat-sheet and all hints'}
          </p>
          <Button variant="danger" onClick={onStart}>
            <Siren size={16} aria-hidden /> Start incident
          </Button>
        </div>
      }
    >
      <div className="space-y-4 text-sm">
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Situation
          </h3>
          <p className="text-slate-200">{def.briefing.situation}</p>
        </section>
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Impact
          </h3>
          <p className="text-slate-200">{def.briefing.impact}</p>
        </section>
        {def.briefing.pages.length > 0 && (
          <section>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
              Pages
            </h3>
            <ul className="space-y-1">
              {def.briefing.pages.map((p) => (
                <li
                  key={p}
                  className="rounded bg-rose-950/40 px-2 py-1 font-mono text-xs text-rose-200 ring-1 ring-rose-900"
                >
                  {p}
                </li>
              ))}
            </ul>
          </section>
        )}
        <section>
          <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Objectives
          </h3>
          <ul className="list-inside list-disc space-y-0.5 text-slate-200">
            {def.objectives.map((o) => (
              <li key={o.id}>{o.label}</li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-slate-400">
            Each objective must hold for 3 ticks (6 s) in a row. The clock pauses when you pause or
            leave the tab.
          </p>
        </section>
      </div>
    </Modal>
  );
}
