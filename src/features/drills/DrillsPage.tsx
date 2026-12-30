import { CheckCircle2, ChevronLeft, ChevronRight, Circle, XCircle } from 'lucide-react';
import { Link, Navigate, useParams } from 'react-router-dom';
import { PageHeader } from '../../components/layout/PageHeader';
import { Card } from '../../components/ui/Card';
import { blastScenarios, commandDrills, tracerScenarios } from '../../data/content';
import { useProgressStore } from '../../store/progressStore';
import { BlastDrill } from './BlastDrill';
import { DRILL_KINDS } from './catalog';
import { CommandDrill } from './CommandDrill';
import { TracerDrill } from './TracerDrill';

function Status({ id }: { id: string }) {
  const r = useProgressStore((s) => s.drillResults[id]);
  if (!r) return <Circle size={16} className="shrink-0 text-slate-600" aria-label="not started" />;
  return r.correct ? (
    <CheckCircle2 size={16} className="shrink-0 text-emerald-400" aria-label="done" />
  ) : (
    <XCircle size={16} className="shrink-0 text-amber-400" aria-label="attempted" />
  );
}

function Hub() {
  const results = useProgressStore((s) => s.drillResults);
  return (
    <>
      <PageHeader
        title="Fundamental Drills"
        intro="Short, focused practice that turns the Lab's mental models into reflexes."
      />
      <div className="grid gap-4 lg:grid-cols-3">
        {DRILL_KINDS.map((k) => (
          <Card key={k.kind} className="space-y-3">
            <header>
              <h2 className="text-lg font-semibold text-slate-50">{k.title}</h2>
              <p className="text-xs text-cyan-400">
                {k.items.filter((i) => results[i.id]?.correct).length}/{k.items.length} done
              </p>
              <p className="mt-2 text-sm text-slate-300">{k.body}</p>
            </header>
            <ol className="space-y-1">
              {k.items.map((i) => (
                <li key={i.id}>
                  <Link
                    to={`/drills/${k.kind}/${i.id}`}
                    className="flex min-h-11 items-center gap-2 rounded-lg px-2 text-sm text-slate-200 hover:bg-slate-800"
                  >
                    <Status id={i.id} />
                    <span>{i.title}</span>
                  </Link>
                </li>
              ))}
            </ol>
          </Card>
        ))}
      </div>
    </>
  );
}

/** Drill hub and runner (task group 17). */
export default function DrillsPage() {
  const { kind, drillId } = useParams();
  if (!kind) return <Hub />;
  const group = DRILL_KINDS.find((k) => k.kind === kind);
  const index = group?.items.findIndex((i) => i.id === drillId) ?? -1;
  const item = group?.items[index];
  if (!group || !item) return <Navigate to="/drills" replace />;
  const prev = group.items[index - 1];
  const next = group.items[index + 1];
  const navCls =
    'inline-flex min-h-11 items-center gap-1 rounded-lg px-3 text-sm text-cyan-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800';
  let body;
  if (group.kind === 'tracer') {
    const t = tracerScenarios.find((x) => x.id === item.id);
    body = t && <TracerDrill key={t.id} scenario={t} />;
  } else if (group.kind === 'blast') {
    const b = blastScenarios.find((x) => x.id === item.id);
    body = b && <BlastDrill key={b.id} scenario={b} />;
  } else {
    const d = commandDrills.find((x) => x.id === item.id);
    body = d && <CommandDrill key={d.id} drill={d} />;
  }
  return (
    <>
      <Link
        to="/drills"
        className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-cyan-300"
      >
        <ChevronLeft size={16} aria-hidden /> All drills
      </Link>
      <PageHeader
        title={item.title}
        intro={`${group.title} · ${index + 1} of ${group.items.length}`}
      />
      {body}
      <nav aria-label="Drill navigation" className="mt-4 flex flex-wrap justify-between gap-2">
        {prev ? (
          <Link to={`/drills/${group.kind}/${prev.id}`} className={navCls}>
            <ChevronLeft size={16} aria-hidden /> {prev.title}
          </Link>
        ) : (
          <span />
        )}
        {next && (
          <Link to={`/drills/${group.kind}/${next.id}`} className={navCls}>
            {next.title} <ChevronRight size={16} aria-hidden />
          </Link>
        )}
      </nav>
    </>
  );
}
