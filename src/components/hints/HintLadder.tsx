import { Lightbulb, Lock, Terminal } from 'lucide-react';
import { cn } from '../../lib/cn';
import { terminalBus, useTerminalOpen } from '../../lib/terminalBus';
import { useProgressStore } from '../../store/progressStore';
import type { RevealedTier } from '../../store/schema';
import { useIsHardcore } from '../../store/settingsStore';
import type { HintSet } from '../../types/content';

export const TIER_NAMES = {
  1: 'Gentle Nudge',
  2: 'First-Principles Clue',
  3: 'Exact Step',
} as const;

export const HARDCORE_L3_NOTE = 'Hardcore Mode: exact steps are off. Use your diagnostics.';

export interface HintLadderProps {
  hints: HintSet;
  /** Highest tier revealed so far (0 = none). */
  revealed: RevealedTier;
  onReveal: (tier: 1 | 2 | 3) => void;
  /** Disables Level 3 (R5.6). */
  hardcore?: boolean;
  className?: string;
}

/** Three-tier hint ladder. Tiers unlock in order (R5.2). */
export function HintLadder({
  hints,
  revealed,
  onReveal,
  hardcore = false,
  className,
}: HintLadderProps) {
  const terminalOpen = useTerminalOpen();
  const tiers = [1, 2, 3] as const;

  return (
    <section aria-label="Hints" className={cn('space-y-2', className)}>
      {tiers.map((tier) => {
        const name = `Level ${tier}: ${TIER_NAMES[tier]}`;
        if (revealed >= tier) {
          return (
            <div key={tier} className="rounded-lg bg-slate-800/60 p-3 ring-1 ring-slate-700">
              <p className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-amber-300">
                <Lightbulb size={14} aria-hidden /> {name}
              </p>
              {tier === 1 && <p className="text-sm text-slate-200">{hints.l1}</p>}
              {tier === 2 && <p className="text-sm text-slate-200">{hints.l2}</p>}
              {tier === 3 && (
                <div className="space-y-2 text-sm text-slate-200">
                  <p>{hints.l3.text}</p>
                  {hints.l3.command && (
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="break-all rounded bg-slate-950 px-2 py-1 font-mono text-xs text-cyan-200">
                        {hints.l3.command}
                      </code>
                      {terminalOpen && (
                        <button
                          type="button"
                          onClick={() => terminalBus.paste(hints.l3.command ?? '')}
                          className="inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-medium text-cyan-300 ring-1 ring-inset ring-cyan-800 hover:bg-cyan-950"
                        >
                          <Terminal size={14} aria-hidden /> Paste to terminal
                        </button>
                      )}
                    </div>
                  )}
                  <p className="text-slate-300">
                    <span className="font-semibold text-slate-100">Why it works: </span>
                    {hints.l3.why}
                  </p>
                </div>
              )}
            </div>
          );
        }

        const blockedByHardcore = tier === 3 && hardcore;
        const unlocked = revealed === tier - 1 && !blockedByHardcore;
        return (
          <div key={tier}>
            <button
              type="button"
              disabled={!unlocked}
              onClick={() => onReveal(tier)}
              className={cn(
                'flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left text-sm ring-1 ring-inset',
                unlocked
                  ? 'text-amber-200 ring-amber-800 hover:bg-amber-950/40'
                  : 'cursor-not-allowed text-slate-500 ring-slate-800',
              )}
            >
              {unlocked ? <Lightbulb size={16} aria-hidden /> : <Lock size={16} aria-hidden />}
              <span>Show {name}</span>
            </button>
            {blockedByHardcore ? (
              <p className="mt-1 px-1 text-xs text-slate-400">{HARDCORE_L3_NOTE}</p>
            ) : (
              !unlocked && <p className="sr-only">Unlocks after Level {tier - 1}.</p>
            )}
          </div>
        );
      })}
    </section>
  );
}

/** HintLadder wired to progress (hint usage) and settings (Hardcore). */
export function ConnectedHintLadder({
  itemId,
  hints,
  className,
}: {
  itemId: string;
  hints: HintSet;
  className?: string;
}) {
  const revealed = useProgressStore((s) => s.hintUsage[itemId] ?? 0);
  const revealHint = useProgressStore((s) => s.revealHint);
  const hardcore = useIsHardcore();
  return (
    <HintLadder
      hints={hints}
      revealed={revealed}
      onReveal={(tier) => revealHint(itemId, tier)}
      hardcore={hardcore}
      className={className}
    />
  );
}
