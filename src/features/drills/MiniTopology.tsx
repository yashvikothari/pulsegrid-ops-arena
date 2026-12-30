import { cn } from '../../lib/cn';
import { MAP_NODE_DEFS } from '../../map/nodes';
import { MAP_NODES, type MapNodeId } from '../../types/content';

const GROUPS = [
  { id: 'edge', label: 'Edge' },
  { id: 'clusters', label: 'Kubernetes' },
  { id: 'data', label: 'Data' },
  { id: 'obs', label: 'Obs-VM' },
] as const;

/** Static topology with the blast radius highlighted (R8.3). */
export function MiniTopology({ affected }: { affected: readonly MapNodeId[] }) {
  const hit = new Set(affected);
  return (
    <div aria-label="Blast radius" className="grid gap-2 sm:grid-cols-4">
      {GROUPS.map((g) => (
        <div key={g.id} className="rounded-lg bg-slate-950/60 p-2 ring-1 ring-slate-800">
          <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
            {g.label}
          </p>
          <ul className="flex flex-wrap gap-1">
            {MAP_NODES.filter(
              (n) =>
                MAP_NODE_DEFS[n].group === g.id ||
                (g.id === 'edge' && MAP_NODE_DEFS[n].group === 'users'),
            ).map((n) => (
              <li
                key={n}
                className={cn(
                  'rounded-md px-2 py-1 text-xs ring-1',
                  hit.has(n)
                    ? 'bg-rose-950 font-semibold text-rose-100 ring-rose-600'
                    : 'text-slate-400 ring-slate-800',
                )}
              >
                {hit.has(n) && <span aria-hidden>✕ </span>}
                {MAP_NODE_DEFS[n].label}
                {hit.has(n) && <span className="sr-only"> (affected)</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
