import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useWorkbenchStore } from '../store/workbenchStore';
import type { MapNodeId } from '../types/content';
import { MAP_NODE_DEFS } from './nodes';

/** Opens the workbench tab mapped to a node (Appendix E) and passes its focus along. */
export function useNodeNavigation(): (id: MapNodeId) => void {
  const [, setParams] = useSearchParams();
  const setFocus = useWorkbenchStore((s) => s.setFocus);
  return useCallback(
    (id: MapNodeId) => {
      const def = MAP_NODE_DEFS[id];
      if (def.focus) setFocus(def.focus);
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.set('tab', def.tab);
          return next;
        },
        { replace: true },
      );
    },
    [setFocus, setParams],
  );
}
