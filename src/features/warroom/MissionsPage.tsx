import { Play } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import { listMissions, PLANNED_MISSIONS } from '../../data/missions';
import { formatClock } from '../../sim/mission/scoring';
import { useProgressStore } from '../../store/progressStore';
import { useSimStore } from '../../store/simStore';

/** Mission list with best rank and MTTR (task 14.3, R20.4). */
export default function MissionsPage() {
  const missions = listMissions();
  const bests = useProgressStore((s) => s.missionBests);
  const current = useSimStore((s) => s.world.mission);
  const ready = new Set(missions.map((m) => m.number));
  const planned = PLANNED_MISSIONS.filter((p) => !ready.has(p.number));
  return (
    <>
      <PageHeader
        title="War-Room Missions"
        intro="Live incidents on a simulated PulseGrid platform. Use the map, terminal, ArgoCD, Grafana, and config editor to restore service, then explain the root cause."
      />
      <ul className="grid gap-4 md:grid-cols-3">
        {missions.map((m) => {
          const best = bests[m.id];
          const inProgress =
            current?.id === m.id &&
            (current.status === 'active' ||
              current.status === 'briefing' ||
              current.status === 'checkpoint');
          return (
            <li key={m.id}>
              <Card className="flex h-full flex-col">
                <p className="text-xs font-semibold uppercase tracking-wide text-rose-300">
                  Mission {m.number}
                </p>
                <h2 className="mt-1 text-lg font-semibold text-slate-50">{m.title}</h2>
                <p className="mt-1 flex-1 text-sm text-slate-300">{m.briefing.impact}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Badge>Par {formatClock(m.parMttrSec)}</Badge>
                  {best ? (
                    <Badge tone="ok">
                      Best {best.rank} · {formatClock(best.mttrSec)}
                    </Badge>
                  ) : (
                    <Badge>Not completed</Badge>
                  )}
                </div>
                <Link
                  to={`/missions/${m.id}`}
                  className="mt-4 inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-cyan-500 px-4 text-sm font-medium text-slate-950 hover:bg-cyan-400"
                >
                  <Play size={16} aria-hidden />{' '}
                  {inProgress ? 'Resume incident' : best ? 'Play again' : 'Start mission'}
                </Link>
              </Card>
            </li>
          );
        })}
        {planned.map((p) => (
          <li key={p.number}>
            <Card className="h-full opacity-80">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-300">
                Mission {p.number}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-50">{p.title}</h2>
              <p className="text-sm text-slate-300">{p.sub}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                <Badge>Par {formatClock(p.parMttrSec)}</Badge>
                <Badge tone="info">Coming next</Badge>
              </div>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
