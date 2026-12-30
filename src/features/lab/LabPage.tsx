import { CheckCircle2, ChevronLeft } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';
import { concepts } from '../../data/content';
import { cn } from '../../lib/cn';
import { conceptPath } from '../../lib/contentLinks';
import { useProgressStore } from '../../store/progressStore';
import { PILLARS, type PillarId } from '../../types/content';
import { ConceptCard } from './ConceptCard';

const PILLAR_BLURBS: Record<PillarId, string> = {
  edge: 'How a request reaches PulseGrid: DNS, CDN and WAF, L4 vs L7 load balancing, TLS, subnets, NAT, and firewalls.',
  k8s: 'Requests vs limits, multi-cluster layout, CNI enforcement, StatefulSets, volumes, and disruption budgets.',
  gitops:
    'Why declarative reconciliation beats imperative fixes, and how images, env vars, and rollouts flow to clusters.',
  data: 'Zero-trust database access, Postgres MVCC and bloat, S3 versioning, and OpenSearch cluster health.',
  obs: 'Push vs scrape, cardinality and retention, sampling, and the SLO math behind error budgets.',
};

function usePillarProgress(pillar: PillarId) {
  const results = useProgressStore((s) => s.conceptResults);
  const list = concepts.filter((c) => c.pillar === pillar);
  return { done: list.filter((c) => results[c.id]?.correct).length, total: list.length };
}

function PillarCard({ id, title, index }: { id: PillarId; title: string; index: number }) {
  const { done, total } = usePillarProgress(id);
  return (
    <Link to={`/lab/${id}`} className="block h-full rounded-xl focus-visible:outline-2">
      <Card className="h-full hover:ring-cyan-700">
        <p className="text-xs font-semibold uppercase tracking-wide text-cyan-400">
          Pillar {index + 1}
        </p>
        <h2 className="mt-1 text-lg font-semibold text-slate-50">{title}</h2>
        <p className="mt-2 text-sm text-slate-300">{PILLAR_BLURBS[id]}</p>
        <div className="mt-3" aria-label={`${done} of ${total} concepts checked`}>
          <div className="h-2 overflow-hidden rounded-full bg-slate-800" aria-hidden>
            <div
              className="h-full bg-emerald-500"
              style={{ width: `${total ? (done / total) * 100 : 0}%` }}
            />
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {done}/{total} concepts checked
          </p>
        </div>
      </Card>
    </Link>
  );
}

function PillarView({
  pillar,
  conceptId,
}: {
  pillar: (typeof PILLARS)[number];
  conceptId?: string;
}) {
  const list = concepts.filter((c) => c.pillar === pillar.id);
  const results = useProgressStore((s) => s.conceptResults);
  const { done, total } = usePillarProgress(pillar.id);
  const current = list.find((c) => c.id === conceptId);
  if (!current) {
    const first = list[0];
    return first ? <Navigate to={conceptPath(first.id)} replace /> : null;
  }
  return (
    <>
      <Link
        to="/lab"
        className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-cyan-300"
      >
        <ChevronLeft size={16} aria-hidden /> All pillars
      </Link>
      <PageHeader
        title={pillar.title}
        intro={`${PILLAR_BLURBS[pillar.id]} ${done}/${total} checked.`}
      />
      <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <nav aria-label={`${pillar.title} concepts`}>
          <ol className="flex gap-2 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">
            {list.map((c, i) => (
              <li key={c.id} className="shrink-0">
                <Link
                  to={conceptPath(c.id)}
                  aria-current={c.id === current.id ? 'page' : undefined}
                  className={cn(
                    'flex min-h-11 items-center gap-2 rounded-lg px-3 text-sm ring-1 ring-inset',
                    c.id === current.id
                      ? 'bg-cyan-950/50 text-cyan-200 ring-cyan-700'
                      : 'text-slate-300 ring-slate-800 hover:bg-slate-800',
                  )}
                >
                  {results[c.id]?.correct ? (
                    <CheckCircle2 size={14} className="text-emerald-400" aria-label="checked" />
                  ) : (
                    <span className="w-3.5 text-xs text-slate-400">{i + 1}</span>
                  )}
                  <span className="whitespace-nowrap lg:whitespace-normal">{c.title}</span>
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <div className="min-w-0">
          <ConceptCard key={current.id} concept={current} />
        </div>
      </div>
    </>
  );
}

/** First-Principles Lab (task 16.1, R6). */
export default function LabPage() {
  const { pillarId, conceptId } = useParams();
  const checked = useProgressStore(
    (s) => concepts.filter((c) => s.conceptResults[c.id]?.correct).length,
  );
  const pillar = PILLARS.find((p) => p.id === pillarId);
  if (pillarId && !pillar) return <Navigate to="/lab" replace />;
  if (pillar) return <PillarView pillar={pillar} conceptId={conceptId} />;
  return (
    <>
      <PageHeader
        title="First-Principles Lab"
        intro={`Learn why each layer exists before you touch a tool. Every concept has a mental model, a what-breaks toggle, a quick check, and three levels of hints. ${checked} of ${concepts.length} concepts checked.`}
      />
      <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {PILLARS.map((p, i) => (
          <li key={p.id}>
            <PillarCard id={p.id} title={p.title} index={i} />
          </li>
        ))}
      </ul>
    </>
  );
}
