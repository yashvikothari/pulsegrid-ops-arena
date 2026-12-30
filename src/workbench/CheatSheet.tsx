import { resolveExample } from '../cli/examples';
import { FAMILIES } from '../cli/registry';
import { useSimStore } from '../store/simStore';

/** Clickable examples per command family (Practice Mode only, R12.6). */
export function CheatSheet({ onPick }: { onPick: (cmd: string) => void }) {
  const world = useSimStore((s) => s.world);
  return (
    <details className="group rounded-lg bg-slate-900 ring-1 ring-slate-800" open>
      <summary className="flex min-h-11 cursor-pointer items-center px-3 text-xs font-semibold uppercase tracking-wide text-slate-300">
        Command cheat-sheet
        <span className="ml-auto text-[11px] font-normal normal-case text-slate-400">
          click to paste, Enter to run
        </span>
      </summary>
      <div className="max-h-48 space-y-2 overflow-y-auto px-3 pb-3">
        {FAMILIES.map((f) => (
          <div key={f.name}>
            <p className="text-[11px] text-slate-400">
              <span className="font-mono font-semibold text-slate-200">{f.name}</span> {f.summary}
            </p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {f.usage
                .map((t) => resolveExample(world, t))
                .map((u) => (
                  <button
                    key={u}
                    type="button"
                    onClick={() => onPick(u)}
                    className="min-h-11 max-w-full truncate rounded-md bg-slate-800 px-2 font-mono text-[11px] text-cyan-200 ring-1 ring-inset ring-slate-700 hover:bg-slate-700"
                    title={u}
                  >
                    {u}
                  </button>
                ))}
            </div>
          </div>
        ))}
      </div>
    </details>
  );
}
