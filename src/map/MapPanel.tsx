import { useState } from 'react';
import type { MapNodeId } from '../types/content';
import { ArchitectureMap } from './ArchitectureMap';
import { NodePopover } from './NodePopover';
import { useNodeNavigation } from './useNodeNavigation';

/**
 * Map plus node details. On desktop (`autoOpen`) a click also opens the node's tab in the
 * workbench next to it. On mobile the map is its own tab, so the popover has an Open button.
 */
export function MapPanel({
  highlighted,
  autoOpen,
}: {
  highlighted?: ReadonlySet<MapNodeId>;
  autoOpen: boolean;
}) {
  const [selected, setSelected] = useState<MapNodeId | null>(null);
  const open = useNodeNavigation();
  return (
    <div className="space-y-2">
      <ArchitectureMap
        selected={selected}
        highlighted={highlighted}
        onSelect={(id) => {
          setSelected(id);
          if (autoOpen) open(id);
        }}
      />
      {selected && (
        <NodePopover
          id={selected}
          onOpen={() => open(selected)}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
