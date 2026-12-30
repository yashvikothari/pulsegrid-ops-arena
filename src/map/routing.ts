/**
 * Edge routing for the architecture map. Each edge is a quadratic curve. If the straight
 * line would cross another node or its label, the curve bends sideways by the smallest
 * offset that clears every obstacle. Endpoints stop at the node ring, not the center.
 */
import type { MapNodeId } from '../types/content';
import type { MapEdge, MapLayout } from './layouts';
import { MAP_NODE_DEFS } from './nodes';

interface Pt {
  x: number;
  y: number;
}
interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Route {
  d: string;
  /** Sampled points along the curve (used by tests). */
  samples: Pt[];
  /** Obstacles the chosen route still touches (0 when routing succeeded). */
  collisions: number;
}

const OFFSETS = [0, 28, -28, 50, -50, 75, -75, 100, -100, 130, -130, 165, -165];
const SAMPLES = 32;

/** Approximate box of a node's label and sub-label, drawn under the circle. */
export function labelBox(L: MapLayout, id: MapNodeId): Box {
  const p = L.nodes[id];
  const def = MAP_NODE_DEFS[id];
  const half = Math.max(def.label.length * 3.6, (def.sub?.length ?? 0) * 2.9) + 4;
  return {
    x0: p.x - half,
    x1: p.x + half,
    y0: p.y + L.radius + 3,
    y1: p.y + L.radius + (def.sub ? 30 : 18),
  };
}

function inBox(p: Pt, b: Box, pad: number): boolean {
  return p.x >= b.x0 - pad && p.x <= b.x1 + pad && p.y >= b.y0 - pad && p.y <= b.y1 + pad;
}

function quad(a: Pt, c: Pt, b: Pt, t: number): Pt {
  const u = 1 - t;
  return {
    x: u * u * a.x + 2 * u * t * c.x + t * t * b.x,
    y: u * u * a.y + 2 * u * t * c.y + t * t * b.y,
  };
}

function unit(dx: number, dy: number): Pt {
  const len = Math.hypot(dx, dy) || 1;
  return { x: dx / len, y: dy / len };
}

function collisions(L: MapLayout, e: MapEdge, samples: Pt[]): number {
  let n = 0;
  for (const id of Object.keys(L.nodes) as MapNodeId[]) {
    const p = L.nodes[id];
    const box = labelBox(L, id);
    const isEnd = id === e.from || id === e.to;
    const hit = samples.some(
      (s) =>
        (!isEnd && Math.hypot(s.x - p.x, s.y - p.y) < L.radius + 7) || (!isEnd && inBox(s, box, 3)),
    );
    if (hit) n++;
  }
  return n;
}

export function routeEdge(L: MapLayout, e: MapEdge): Route {
  const a = L.nodes[e.from];
  const b = L.nodes[e.to];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const normal = unit(-(b.y - a.y), b.x - a.x);
  let best: Route | null = null;
  for (const off of OFFSETS) {
    const c = { x: mid.x + normal.x * off, y: mid.y + normal.y * off };
    const ds = unit(c.x - a.x, c.y - a.y);
    const de = unit(b.x - c.x, b.y - c.y);
    const gap = L.radius + 4;
    const s = { x: a.x + ds.x * gap, y: a.y + ds.y * gap };
    const t = { x: b.x - de.x * gap, y: b.y - de.y * gap };
    const samples = Array.from({ length: SAMPLES + 1 }, (_, i) => quad(s, c, t, i / SAMPLES));
    const route: Route = {
      d: `M${s.x.toFixed(1)} ${s.y.toFixed(1)} Q${c.x.toFixed(1)} ${c.y.toFixed(1)} ${t.x.toFixed(1)} ${t.y.toFixed(1)}`,
      samples,
      collisions: collisions(L, e, samples),
    };
    if (route.collisions === 0) return route;
    if (!best || route.collisions < best.collisions) best = route;
  }
  return best as Route;
}

export function routeAll(L: MapLayout, edges: readonly MapEdge[]): Route[] {
  return edges.map((e) => routeEdge(L, e));
}
