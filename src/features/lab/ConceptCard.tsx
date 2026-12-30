import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Quiz } from '../../components/quiz/Quiz';
import { Card } from '../../components/ui/Card';
import { Toggle } from '../../components/ui/Toggle';
import { blastScenarios, commandDrills, tracerScenarios } from '../../data/content';
import { getMission } from '../../data/missions';
import { drillPath } from '../../lib/contentLinks';
import { useProgressStore } from '../../store/progressStore';
import type { ConceptDef } from '../../types/content';
import { Diagram } from './Diagram';

const drillTitle = (id: string) =>
  [...tracerScenarios, ...blastScenarios, ...commandDrills].find((d) => d.id === id)?.title ?? id;

/** One First-Principles concept (R6.3). */
export function ConceptCard({ concept }: { concept: ConceptDef }) {
  const [broken, setBroken] = useState(false);
  const result = useProgressStore((s) => s.conceptResults[concept.id]);
  const recordConcept = useProgressStore((s) => s.recordConcept);
  const linkCls =
    'inline-flex min-h-11 items-center rounded-lg px-3 text-xs text-cyan-300 ring-1 ring-inset ring-slate-700 hover:bg-slate-800';
  return (
    <Card className="space-y-5" aria-labelledby={`concept-${concept.id}`}>
      <header className="flex items-start gap-2">
        <h2 id={`concept-${concept.id}`} className="flex-1 text-lg font-semibold text-slate-50">
          {concept.title}
        </h2>
        {result?.correct && (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-300">
            <CheckCircle2 size={16} aria-hidden /> Checked
          </span>
        )}
      </header>
      <section>
        <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Mental model
        </h3>
        <p className="text-sm leading-6 text-slate-200">{concept.mentalModel}</p>
      </section>
      <section className="space-y-3 rounded-xl bg-slate-950/50 p-3 ring-1 ring-slate-800">
        <Diagram spec={concept.diagram} broken={broken} label={concept.title} />
        <Toggle
          label={`What breaks? ${concept.breaks.toggleLabel}`}
          checked={broken}
          onChange={setBroken}
        />
        {broken && (
          <div role="status" className="space-y-1 text-sm">
            <p className="text-rose-200">
              <span className="font-semibold">What you see: </span>
              {concept.breaks.whatBreaks}
            </p>
            <p className="text-slate-300">
              <span className="font-semibold text-slate-100">Why: </span>
              {concept.breaks.mechanism}
            </p>
          </div>
        )}
      </section>
      <section>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
          Quick check
        </h3>
        <Quiz
          key={concept.id}
          id={concept.id}
          question={concept.check}
          initialAnswerId={result?.correct ? result.optionId : undefined}
          onAnswered={(correct, optionId) => recordConcept(concept.id, optionId, correct)}
        />
      </section>
      {(concept.links.drills.length > 0 || concept.links.missions.length > 0) && (
        <section>
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
            Practice it
          </h3>
          <div className="flex flex-wrap gap-2">
            {concept.links.drills.map((d) => (
              <Link key={d} to={drillPath(d)} className={linkCls}>
                Drill: {drillTitle(d)}
              </Link>
            ))}
            {concept.links.missions.map((m) => (
              <Link key={m} to={`/missions/${m}`} className={linkCls}>
                Mission {getMission(m)?.number}: {getMission(m)?.title}
              </Link>
            ))}
          </div>
        </section>
      )}
    </Card>
  );
}
