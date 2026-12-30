import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from 'react';

export interface View {
  x: number;
  y: number;
  k: number;
}

export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 3;
const IDENTITY: View = { x: 0, y: 0, k: 1 };

const clampK = (k: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));

/** Zoom around a point (in viewBox units), keeping that point fixed on screen. */
export function zoomAt(v: View, factor: number, px: number, py: number): View {
  const k = clampK(v.k * factor);
  const f = k / v.k;
  return { k, x: px - (px - v.x) * f, y: py - (py - v.y) * f };
}

/**
 * Drag to pan, pinch or wheel to zoom, and Fit to reset (task 12.3, R11.5).
 * Works in SVG viewBox units, so it is independent of the rendered size.
 */
export function usePanZoom(svgRef: RefObject<SVGSVGElement | null>, viewWidth: number) {
  const [view, setView] = useState<View>(IDENTITY);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  const last = useRef<{ x: number; y: number; dist?: number } | null>(null);

  const unitsPerPx = useCallback(() => {
    const w = svgRef.current?.getBoundingClientRect().width ?? 0;
    return w > 0 ? viewWidth / w : 1;
  }, [svgRef, viewWidth]);

  const toView = useCallback(
    (clientX: number, clientY: number) => {
      const r = svgRef.current?.getBoundingClientRect();
      const u = unitsPerPx();
      return { x: (clientX - (r?.left ?? 0)) * u, y: (clientY - (r?.top ?? 0)) * u };
    },
    [svgRef, unitsPerPx],
  );

  const onPointerDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved.current = false;
    last.current = null;
  };

  const onPointerMove = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!pointers.current.has(e.pointerId)) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const u = unitsPerPx();
    if (pts.length === 1) {
      const p = pts[0] as { x: number; y: number };
      if (last.current) {
        const dx = (p.x - last.current.x) * u;
        const dy = (p.y - last.current.y) * u;
        if (Math.abs(dx) + Math.abs(dy) > 0.5) moved.current = true;
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }
      last.current = { x: p.x, y: p.y };
    } else if (pts.length === 2) {
      const [a, b] = pts as [{ x: number; y: number }, { x: number; y: number }];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid = toView((a.x + b.x) / 2, (a.y + b.y) / 2);
      if (last.current?.dist) {
        const factor = dist / last.current.dist;
        setView((v) => zoomAt(v, factor, mid.x, mid.y));
      }
      moved.current = true;
      last.current = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist };
    }
  };

  const onPointerUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    pointers.current.delete(e.pointerId);
    last.current = null;
  };

  // React's onWheel is passive, so attach a non-passive listener to stop page scrolling.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 1) return;
      e.preventDefault();
      const p = toView(e.clientX, e.clientY);
      setView((v) => zoomAt(v, Math.exp(-e.deltaY * 0.0015), p.x, p.y));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [svgRef, toView]);

  return {
    view,
    transform: `translate(${view.x} ${view.y}) scale(${view.k})`,
    /** True if the last pointer gesture panned or zoomed (so it was not a click). */
    wasDrag: () => moved.current,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onPointerLeave: onPointerUp,
    },
    zoomIn: () => setView((v) => zoomAt(v, 1.25, viewWidth / 2, viewWidth / 2)),
    zoomOut: () => setView((v) => zoomAt(v, 0.8, viewWidth / 2, viewWidth / 2)),
    fit: () => setView(IDENTITY),
  };
}
