import { Maximize2, Minus, Plus } from 'lucide-react';
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { cn } from '../lib/cn';
import { nodeHealth } from '../sim/world/selectors';
import { useSimStore } from '../store/simStore';
import { MAP_NODES, type MapNodeId } from '../types/content';
import { NODE_HEALTH } from '../workbench/nodeHealth';
import { edgeRps, flowDuration } from './flows';
import { HORIZONTAL, MAP_EDGES, VERTICAL, type MapLayout } from './layouts';
import { MAP_NODE_DEFS } from './nodes';
import { routeAll } from './routing';
import { usePanZoom } from './usePanZoom';

export interface ArchitectureMapProps {
  selected?: MapNodeId | null;
  onSelect: (id: MapNodeId) => void;
  /** Nodes touched by active faults (dashed outline, R21.4). */
  highlighted?: ReadonlySet<MapNodeId>;
  /** Force a layout. By default the container width decides. */
  layout?: 'horizontal' | 'vertical';
  className?: string;
}

/** Text halo in the panel color, so any line passing near a label is hidden behind it. */
const HALO = {
  stroke: '#0b1222',
  strokeWidth: 4,
  strokeLinejoin: 'round',
  paintOrder: 'stroke',
} as const;

/** Container width, or undefined until measured (and in jsdom). */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [width, setWidth] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Live, clickable SVG topology (task 12.2, R11). */
export function ArchitectureMap({
  selected,
  onSelect,
  highlighted,
  layout,
  className,
}: ArchitectureMapProps) {
  const world = useSimStore((s) => s.world);
  const reducedMotion = useReducedMotion();
  const [wrapRef, width] = useWidth<HTMLDivElement>();
  const L: MapLayout =
    layout === 'vertical' || (!layout && width !== undefined && width < 560)
      ? VERTICAL
      : HORIZONTAL;
  const svgRef = useRef<SVGSVGElement>(null);
  const pz = usePanZoom(svgRef, L.width);
  const health = useMemo(() => nodeHealth(world), [world]);
  const routes = useMemo(() => routeAll(L, MAP_EDGES), [L]);
  const r = L.radius;

  const select = (id: MapNodeId) => {
    if (!pz.wasDrag()) onSelect(id);
  };
  const onKey = (id: MapNodeId) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
    }
  };

  const zoomBtn =
    'inline-flex h-11 w-11 items-center justify-center rounded-lg bg-slate-900/90 text-slate-200 ring-1 ring-slate-700 hover:bg-slate-800';

  return (
    <div
      ref={wrapRef}
      className={cn(
        'relative overflow-hidden rounded-xl bg-slate-900 ring-1 ring-slate-800',
        className,
      )}
    >
      <svg
        ref={svgRef}
        viewBox={`0 0 ${L.width} ${L.height}`}
        role="group"
        aria-label="PulseGrid architecture map"
        className="block h-auto w-full touch-none select-none"
        {...pz.handlers}
      >
        <g transform={pz.transform}>
          {L.groups.map((g) => (
            <g key={g.id} aria-hidden>
              <rect
                x={g.x}
                y={g.y}
                width={g.w}
                height={g.h}
                rx={12}
                fill="#0b1222"
                stroke="#1e293b"
              />
              <text x={g.x + 10} y={g.y + 16} fontSize={11} fill="#64748b" fontWeight={600}>
                {g.label}
              </text>
            </g>
          ))}
          <g aria-hidden>
            {MAP_EDGES.map((e, i) => {
              const rps = edgeRps(world, e);
              const dur = flowDuration(rps);
              const down = health[e.to].health === 'down';
              const animate = !reducedMotion && dur > 0 && e.kind !== 'control';
              return (
                <path
                  key={`${e.from}-${e.to}`}
                  d={routes[i]?.d}
                  fill="none"
                  data-edge={`${e.from}>${e.to}`}
                  stroke={
                    down
                      ? '#fb7185'
                      : e.kind === 'control'
                        ? '#64748b'
                        : e.kind === 'telemetry'
                          ? '#475569'
                          : '#38bdf8'
                  }
                  strokeOpacity={e.kind === 'flow' ? 0.75 : 0.7}
                  strokeWidth={
                    e.kind === 'flow' ? 1.5 + Math.min(3, Math.log10(rps + 1) / 1.2) : 1.2
                  }
                  strokeDasharray={e.kind === 'control' ? '3 5' : animate ? '6 8' : undefined}
                  strokeLinecap="round"
                  className={animate ? 'pg-flow' : undefined}
                  style={animate ? { animationDuration: `${dur}s` } : undefined}
                />
              );
            })}
          </g>
          {MAP_NODES.map((id) => {
            const p = L.nodes[id];
            const def = MAP_NODE_DEFS[id];
            const h = health[id];
            const hv = NODE_HEALTH[h.health];
            const isSel = selected === id;
            const isHot = highlighted?.has(id) ?? false;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-label={`${def.label}, ${hv.label}: ${h.reason}`}
                aria-pressed={isSel}
                data-node={id}
                data-health={h.health}
                onClick={() => select(id)}
                onKeyDown={onKey(id)}
                className="cursor-pointer outline-none [&:focus-visible>circle.ring]:stroke-cyan-300"
                transform={`translate(${p.x} ${p.y})`}
              >
                {isHot && (
                  <circle
                    r={r + 9}
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth={2}
                    strokeDasharray="4 4"
                    aria-hidden
                  />
                )}
                <circle
                  className="ring"
                  r={r + 4}
                  fill="none"
                  stroke={isSel ? '#22d3ee' : 'transparent'}
                  strokeWidth={3}
                />
                <circle r={r} fill="#0f172a" stroke={hv.stroke} strokeWidth={3} />
                <text
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={r * 0.8}
                  fontWeight={700}
                  fill={hv.stroke}
                  aria-hidden
                >
                  {hv.icon}
                </text>
                <text
                  y={r + 14}
                  textAnchor="middle"
                  fontSize={12}
                  fill="#e2e8f0"
                  fontWeight={600}
                  aria-hidden
                  {...HALO}
                >
                  {def.label}
                </text>
                {def.sub && (
                  <text
                    y={r + 26}
                    textAnchor="middle"
                    fontSize={9.5}
                    fill="#94a3b8"
                    aria-hidden
                    {...HALO}
                  >
                    {def.sub}
                  </text>
                )}
              </g>
            );
          })}
        </g>
      </svg>
      <div className="absolute right-2 top-2 flex flex-col gap-1.5">
        <button type="button" className={zoomBtn} onClick={pz.zoomIn} aria-label="Zoom in">
          <Plus size={16} aria-hidden />
        </button>
        <button type="button" className={zoomBtn} onClick={pz.zoomOut} aria-label="Zoom out">
          <Minus size={16} aria-hidden />
        </button>
        <button type="button" className={zoomBtn} onClick={pz.fit} aria-label="Fit map">
          <Maximize2 size={16} aria-hidden />
        </button>
      </div>
      <ul
        aria-label="Map legend"
        className="flex flex-wrap gap-x-3 gap-y-1 border-t border-slate-800 px-3 py-2 text-[11px] text-slate-400"
      >
        {(['healthy', 'degraded', 'down'] as const).map((k) => (
          <li key={k} className={NODE_HEALTH[k].text}>
            {NODE_HEALTH[k].icon} {NODE_HEALTH[k].label}
          </li>
        ))}
        {highlighted && highlighted.size > 0 && <li className="text-amber-300">◌ fault target</li>}
        <li>— traffic and telemetry · - - control (ArgoCD, Teleport)</li>
      </ul>
    </div>
  );
}
