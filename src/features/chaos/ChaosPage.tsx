import { ComingSoon, PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';

const FAULTS = [
  'Cache key explosion',
  'Private NAT gateway detached',
  'Traefik scaled to 1 replica',
  'Stage memory overcommit',
  'Postgres autovacuum disabled',
  'Prometheus cardinality explosion',
];

export default function ChaosPage() {
  return (
    <>
      <PageHeader
        title="Chaos Sandbox"
        intro="Break PulseGrid on purpose. Toggle synthetic faults, watch the map and dashboards react, and read the mechanism behind each effect."
      />
      <Card>
        <h2 className="mb-2 text-sm font-semibold text-slate-100">Faults</h2>
        <ul className="grid gap-2 sm:grid-cols-2">
          {FAULTS.map((f) => (
            <li key={f} className="rounded-lg bg-slate-800/60 px-3 py-2 text-sm text-slate-200">
              {f}
            </li>
          ))}
        </ul>
      </Card>
      <div className="mt-6">
        <ComingSoon what="Fault toggles go live with the simulation engine." />
      </div>
    </>
  );
}
