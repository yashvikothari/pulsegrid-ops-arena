import { ComingSoon, PageHeader } from '../../components/layout/PageHeader';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';

const MISSIONS = [
  {
    n: 1,
    title: 'GitOps selfHeal Rollback Trap',
    sub: 'plus a stuck Blue-Green rollout',
    par: '6:00',
  },
  {
    n: 2,
    title: 'Flannel vs Cilium NetworkPolicy Split',
    sub: 'plus stage memory overcommit',
    par: '8:00',
  },
  {
    n: 3,
    title: 'CDN 504 Image Storm',
    sub: 'cache key, S3 latency, Traefik, WAF, and a dev crawler',
    par: '10:00',
  },
];

export default function MissionsPage() {
  return (
    <>
      <PageHeader
        title="War-Room Missions"
        intro="Live incidents on a simulated PulseGrid platform. Use the map, terminal, ArgoCD, Grafana, and config editor to restore service, then explain the root cause."
      />
      <ul className="grid gap-4 md:grid-cols-3">
        {MISSIONS.map((m) => (
          <li key={m.n}>
            <Card className="h-full">
              <p className="text-xs font-semibold uppercase tracking-wide text-rose-300">
                Mission {m.n}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-50">{m.title}</h2>
              <p className="text-sm text-slate-300">{m.sub}</p>
              <div className="mt-3">
                <Badge>Par {m.par}</Badge>
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <ComingSoon what="The simulator is being built. Missions unlock when it is ready." />
      </div>
    </>
  );
}
