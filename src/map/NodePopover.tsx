import { X } from 'lucide-react';
import { useMemo } from 'react';
import { Button } from '../components/ui/Button';
import { nodeHealth } from '../sim/world/selectors';
import { useSimStore } from '../store/simStore';
import type { MapNodeId } from '../types/content';
import { NODE_HEALTH } from '../workbench/nodeHealth';
import { MAP_NODE_DEFS, TAB_LABELS } from './nodes';

/** Live details for the selected map node, with a jump to its console tab (R11.4). */
export function NodePopover({
  id,
  onOpen,
  onClose,
}: {
  id: MapNodeId;
  onOpen: () => void;
  onClose: () => void;
}) {
  const world = useSimStore((s) => s.world);
  const status = useMemo(() => nodeHealth(world)[id], [world, id]);
  const def = MAP_NODE_DEFS[id];
  const hv = NODE_HEALTH[status.health];
  return (
    <section
      aria-label={`${def.label} details`}
      className="rounded-xl bg-slate-900 p-3 ring-1 ring-slate-700"
    >
      <header className="flex items-start gap-2">
        <div className="flex-1">
          <h3 className="text-sm font-semibold text-slate-50">{def.label}</h3>
          <p className={`text-xs ${hv.text}`}>
            {hv.icon} {hv.label}: {status.reason}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="inline-flex h-11 w-11 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-800"
        >
          <X size={16} aria-hidden />
        </button>
      </header>
      <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
        {status.metrics.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-slate-400">{k}</dt>
            <dd className="text-right font-mono text-slate-100">{v}</dd>
          </div>
        ))}
      </dl>
      <Button size="sm" variant="primary" className="mt-3 w-full" onClick={onOpen}>
        Open {TAB_LABELS[def.tab]}
      </Button>
    </section>
  );
}
