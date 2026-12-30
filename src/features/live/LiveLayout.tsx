import type { ReactNode } from 'react';
import { LG_QUERY, useMediaQuery } from '../../hooks/useMediaQuery';
import { MapPanel } from '../../map/MapPanel';
import type { MapNodeId } from '../../types/content';
import { WorkbenchTabs, type ExtraTab } from '../../workbench/WorkbenchTabs';

export interface LiveLayoutProps {
  highlighted?: ReadonlySet<MapNodeId>;
  /** Shown under the map on desktop, or as its own first tab on mobile. */
  side?: { id: string; label: string; content: ReactNode };
}

/** Split screen at 1024 px and up (map left, workbench right); one tab strip below (R16.2). */
export function LiveLayout({ highlighted, side }: LiveLayoutProps) {
  const wide = useMediaQuery(LG_QUERY);
  if (wide) {
    return (
      <div className="grid grid-cols-2 gap-4">
        <div className="min-w-0 space-y-4">
          <MapPanel highlighted={highlighted} autoOpen />
          {side?.content}
        </div>
        <div className="min-w-0">
          <WorkbenchTabs />
        </div>
      </div>
    );
  }
  const extra: ExtraTab[] = [
    ...(side ? [{ id: side.id, label: side.label, content: side.content }] : []),
    { id: 'map', label: 'Map', content: <MapPanel highlighted={highlighted} autoOpen={false} /> },
  ];
  return <WorkbenchTabs extra={extra} />;
}
