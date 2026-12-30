import { describe, expect, it } from 'vitest';
import { HORIZONTAL, MAP_EDGES, VERTICAL } from './layouts';
import { labelBox, routeEdge } from './routing';

describe('map edge routing', () => {
  for (const [name, L] of [
    ['horizontal', HORIZONTAL],
    ['vertical', VERTICAL],
  ] as const) {
    it(`${name}: no edge crosses another node or label`, () => {
      const bad = MAP_EDGES.map((e) => ({
        e: `${e.from}>${e.to}`,
        n: routeEdge(L, e).collisions,
      })).filter((x) => x.n > 0);
      expect(bad).toEqual([]);
    });

    it(`${name}: labels do not overlap each other or other nodes`, () => {
      const ids = Object.keys(L.nodes) as (keyof typeof L.nodes)[];
      for (const a of ids) {
        const ba = labelBox(L, a);
        for (const b of ids) {
          if (a === b) continue;
          const bb = labelBox(L, b);
          const overlap = ba.x0 < bb.x1 && bb.x0 < ba.x1 && ba.y0 < bb.y1 && bb.y0 < ba.y1;
          expect(overlap, `${a} label overlaps ${b} label`).toBe(false);
          const p = L.nodes[b];
          const cx = Math.max(ba.x0, Math.min(p.x, ba.x1));
          const cy = Math.max(ba.y0, Math.min(p.y, ba.y1));
          expect(Math.hypot(cx - p.x, cy - p.y) > L.radius, `${a} label overlaps node ${b}`).toBe(
            true,
          );
        }
      }
    });
  }

  it('starts and ends at the node rings, not the centers', () => {
    const r = routeEdge(HORIZONTAL, { from: 'users', to: 'cdn-waf', kind: 'flow' });
    expect(r.d.startsWith(`M${(40 + 26).toFixed(1)} 230.0`)).toBe(true);
  });

  it('prod edges heading down start below the Cilium sub-label', () => {
    for (const L of [HORIZONTAL, VERTICAL]) {
      const box = labelBox(L, 'cluster-prod');
      for (const e of MAP_EDGES.filter(
        (x) => x.from === 'cluster-prod' || x.to === 'cluster-prod',
      )) {
        const inside = routeEdge(L, e).samples.filter(
          (p) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1,
        );
        expect(inside, `${e.from}>${e.to}`).toEqual([]);
      }
    }
    const down = routeEdge(HORIZONTAL, { from: 'cluster-prod', to: 'otel', kind: 'telemetry' });
    expect(down.samples[0]?.y).toBeGreaterThan(labelBox(HORIZONTAL, 'cluster-prod').y1);
  });
});
