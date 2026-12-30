import { Pause, Play, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Toggle } from '../../components/ui/Toggle';
import { FAULTS } from '../../data/faults';
import { getMission } from '../../data/missions';
import { useSimLoop } from '../../hooks/useSimLoop';
import { MAP_NODE_DEFS } from '../../map/nodes';
import { useSimStore } from '../../store/simStore';
import { useWorkbenchStore } from '../../store/workbenchStore';
import type { MapNodeId, MetricKey } from '../../types/content';
import { LiveLayout } from '../live/LiveLayout';

const METRIC_LABELS: Record<MetricKey, string> = {
  cdnHitPct: 'cache hit %',
  edgeRps: 'edge RPS',
  originRps: 'origin RPS',
  originP99Ms: 'origin p99',
  rate5xxPct: '5xx rate',
  rate504Pct: '504 rate',
  cpuUsageM: 'CPU',
  memUsageMi: 'memory',
  errorBudgetPct: 'error budget',
  burnRate: 'burn rate',
  dbLatencyMs: 'DB latency',
  tsdbSeries: 'TSDB series',
  retentionDays: 'retention',
  egressErrors: 'egress errors',
};

function FaultCards() {
  const active = useSimStore((s) => s.world.faults);
  const dispatch = useSimStore((s) => s.dispatch);
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {FAULTS.map((f) => {
        const on = f.id in active;
        return (
          <li key={f.id}>
            <Card className={on ? 'ring-amber-600' : undefined}>
              <Toggle
                label={f.label}
                checked={on}
                onChange={(v) =>
                  dispatch({ type: 'fault/set', id: f.id, on: v }, { source: 'sandbox' })
                }
              />
              <p className="mt-2 text-xs text-slate-300">{f.mechanism}</p>
              <div className="mt-2 flex flex-wrap gap-1">
                {f.affects.nodes.map((n) => (
                  <Badge key={n} tone={on ? 'warn' : 'neutral'}>
                    {MAP_NODE_DEFS[n].label}
                  </Badge>
                ))}
                {f.affects.metrics.map((m) => (
                  <Badge key={m} tone="info">
                    {METRIC_LABELS[m]}
                  </Badge>
                ))}
              </div>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

/** Chaos Sandbox (task group 13, R21). */
export default function ChaosPage() {
  const mission = useSimStore((s) => s.world.mission);
  const inMission = !!mission && mission.status !== 'complete' && mission.status !== 'abandoned';
  const [leave, setLeave] = useState(!inMission);
  const enterSandbox = useSimStore((s) => s.enterSandbox);
  const reset = useSimStore((s) => s.reset);
  const running = useSimStore((s) => s.running);
  const start = useSimStore((s) => s.start);
  const stop = useSimStore((s) => s.stop);
  const faults = useSimStore((s) => s.world.faults);
  const ready = leave && !mission;

  const enterScope = useWorkbenchStore((s) => s.enterScope);
  useEffect(() => {
    if (!leave) return;
    enterSandbox();
    enterScope('sandbox');
  }, [leave, enterSandbox, enterScope]);
  useSimLoop(ready);

  const highlighted = useMemo(() => {
    const set = new Set<MapNodeId>();
    for (const f of FAULTS) if (f.id in faults) f.affects.nodes.forEach((n) => set.add(n));
    return set;
  }, [faults]);

  return (
    <>
      <PageHeader
        title="Chaos Sandbox"
        intro="Break PulseGrid on purpose. Toggle synthetic faults, watch the map and dashboards react, and read the mechanism behind each effect."
      />
      {!leave ? (
        <Card className="space-y-3">
          <p className="text-sm text-slate-200">
            Mission {getMission(mission?.id ?? '')?.number ?? ''} is still in progress. The sandbox
            uses its own healthy platform, so opening it ends that mission without a rank.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" onClick={() => setLeave(true)}>
              End mission and open sandbox
            </Button>
            <Link
              to={`/missions/${mission?.id ?? ''}`}
              className="inline-flex min-h-11 items-center rounded-lg px-4 text-sm text-cyan-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800"
            >
              Back to the mission
            </Link>
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button onClick={() => (running ? stop() : start())} aria-pressed={!running}>
              {running ? <Pause size={16} aria-hidden /> : <Play size={16} aria-hidden />}{' '}
              {running ? 'Pause' : 'Resume'}
            </Button>
            <Button variant="ghost" onClick={() => reset()}>
              <RotateCcw size={16} aria-hidden /> Reset to healthy
            </Button>
            <p className="text-xs text-slate-400">
              {Object.keys(faults).length} of {FAULTS.length} faults active · effects show within 2
              ticks (4 s)
            </p>
          </div>
          <FaultCards />
          <LiveLayout highlighted={highlighted} />
        </div>
      )}
    </>
  );
}
