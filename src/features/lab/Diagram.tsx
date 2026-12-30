import { ArrowDown, ArrowRight, X } from 'lucide-react';
import { Fragment } from 'react';
import { cn } from '../../lib/cn';
import type { DiagramSpec } from '../../types/content';

/**
 * Concept flow diagram (R6.3, R6.4). Steps flow top to bottom on phones and left to right
 * from `sm`, so it never needs horizontal scrolling. Broken state is shown with icons and
 * text as well as color.
 */
export function Diagram({
  spec,
  broken,
  label,
}: {
  spec: DiagramSpec;
  broken: boolean;
  label: string;
}) {
  const down = new Set(broken ? (spec.broken.down ?? []) : []);
  const cut = new Set(broken ? (spec.broken.cut ?? []) : []);
  return (
    <figure aria-label={`${label}: ${broken ? 'broken' : 'working'} state`} className="space-y-2">
      <ol className="flex flex-col items-stretch gap-1 sm:flex-row sm:items-center">
        {spec.steps.map((s, i) => {
          const isDown = down.has(s.id);
          const sub = broken ? (spec.broken.sub?.[s.id] ?? s.sub) : s.sub;
          const changed = broken && spec.broken.sub?.[s.id] !== undefined;
          const link = spec.links?.[i];
          return (
            <Fragment key={s.id}>
              <li
                className={cn(
                  'min-w-0 flex-1 rounded-lg px-3 py-2 text-center ring-1 transition-colors',
                  isDown
                    ? 'bg-rose-950/60 ring-rose-600'
                    : changed
                      ? 'bg-amber-950/50 ring-amber-600'
                      : 'bg-slate-800/70 ring-slate-700',
                )}
              >
                <p
                  className={cn(
                    'break-words text-sm font-semibold',
                    isDown ? 'text-rose-200' : 'text-slate-100',
                  )}
                >
                  {isDown && <X size={14} className="mr-1 inline" aria-label="broken" />}
                  {s.label}
                </p>
                {sub && (
                  <p
                    className={cn(
                      'break-words text-[11px]',
                      changed ? 'text-amber-200' : 'text-slate-400',
                    )}
                  >
                    {sub}
                  </p>
                )}
              </li>
              {i < spec.steps.length - 1 && (
                <li
                  aria-hidden
                  className={cn(
                    'flex shrink-0 items-center justify-center gap-1 text-[10px]',
                    cut.has(i) ? 'text-rose-400' : 'text-slate-400',
                  )}
                >
                  {cut.has(i) ? <X size={16} /> : <ArrowDown size={16} className="sm:hidden" />}
                  {!cut.has(i) && <ArrowRight size={16} className="hidden sm:block" />}
                  {link && <span className="max-w-[7rem] truncate sm:hidden">{link}</span>}
                </li>
              )}
            </Fragment>
          );
        })}
      </ol>
      {spec.links && (
        <p className="hidden text-[11px] text-slate-400 sm:block">
          {spec.links.filter(Boolean).join(' → ')}
        </p>
      )}
      {broken && <figcaption className="text-xs text-rose-200">{spec.broken.note}</figcaption>}
    </figure>
  );
}
