import { ComingSoon, PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';
import { PILLARS, type PillarId } from '../../types/content';

const PILLAR_BLURBS: Record<PillarId, string> = {
  edge: 'How a request reaches PulseGrid: DNS, CDN and WAF, L4 vs L7 load balancing, TLS, subnets, NAT, and firewalls.',
  k8s: 'Requests vs limits, multi-cluster layout, CNI enforcement, StatefulSets, volumes, and disruption budgets.',
  gitops:
    'Why declarative reconciliation beats imperative fixes, and how images, env vars, and rollouts flow to clusters.',
  data: 'Zero-trust database access, Postgres MVCC and bloat, S3 versioning, and OpenSearch cluster health.',
  obs: 'Push vs scrape, cardinality and retention, sampling, and the SLO math behind error budgets.',
};

export default function LabPage() {
  return (
    <>
      <PageHeader
        title="First-Principles Lab"
        intro="Learn why each layer exists before you touch a tool. Every concept has a mental model, a what-breaks toggle, a quick check, and three levels of hints."
      />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {PILLARS.map((p, i) => (
          <li key={p.id}>
            <Card className="h-full">
              <p className="text-xs font-semibold uppercase tracking-wide text-cyan-400">
                Pillar {i + 1}
              </p>
              <h2 className="mt-1 text-lg font-semibold text-slate-50">{p.title}</h2>
              <p className="mt-2 text-sm text-slate-300">{PILLAR_BLURBS[p.id]}</p>
            </Card>
          </li>
        ))}
      </ul>
      <div className="mt-6">
        <ComingSoon what="Concept cards are being written and will appear here." />
      </div>
    </>
  );
}
