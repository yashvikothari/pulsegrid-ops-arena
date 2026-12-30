import type { ReactNode } from 'react';
import { cn } from '../../lib/cn';

export type BadgeTone = 'neutral' | 'ok' | 'warn' | 'err' | 'info';

const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-800 text-slate-200 ring-slate-600',
  ok: 'bg-emerald-950 text-emerald-300 ring-emerald-700',
  warn: 'bg-amber-950 text-amber-300 ring-amber-700',
  err: 'bg-rose-950 text-rose-300 ring-rose-700',
  info: 'bg-cyan-950 text-cyan-300 ring-cyan-700',
};

export function Badge({ tone = 'neutral', children }: { tone?: BadgeTone; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
        TONES[tone],
      )}
    >
      {children}
    </span>
  );
}
