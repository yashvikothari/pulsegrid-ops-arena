import { lazy, Suspense, type ReactNode } from 'react';
import { Tabs, type TabItem } from '../components/ui/Tabs';
import { TAB_LABELS } from '../map/nodes';
import { WORKBENCH_TABS } from '../store/workbenchStore';
import { ArgoTree } from './ArgoTree';
import { ConfigEditor } from './ConfigEditor';
import { Terminal } from './Terminal';
import { useTabParam } from './useTabParam';

// Recharts is the heaviest dependency; load it only when the Grafana tab opens.
const GrafanaView = lazy(() => import('./GrafanaView').then((m) => ({ default: m.GrafanaView })));

export interface ExtraTab {
  id: string;
  label: ReactNode;
  content: ReactNode;
}

/**
 * Terminal, ArgoCD, Grafana, and Config, with the active tab in `?tab=` (task 11.5).
 * Mobile screens pass Map and Objectives as extra tabs.
 */
export function WorkbenchTabs({
  extra = [],
  defaultTab,
}: {
  extra?: ExtraTab[];
  defaultTab?: string;
}) {
  const ids = [...extra.map((e) => e.id), ...WORKBENCH_TABS];
  const [tab, setTab] = useTabParam(ids, defaultTab ?? extra[0]?.id ?? 'terminal');
  const items: TabItem[] = [
    ...extra,
    { id: 'terminal', label: TAB_LABELS.terminal, content: <Terminal /> },
    { id: 'argocd', label: TAB_LABELS.argocd, content: <ArgoTree /> },
    {
      id: 'grafana',
      label: TAB_LABELS.grafana,
      content: (
        <Suspense fallback={<p className="text-xs text-slate-400">Loading dashboards…</p>}>
          <GrafanaView />
        </Suspense>
      ),
    },
    { id: 'config', label: TAB_LABELS.config, content: <ConfigEditor /> },
  ];
  return <Tabs label="Workbench" items={items} value={tab} onChange={setTab} />;
}
