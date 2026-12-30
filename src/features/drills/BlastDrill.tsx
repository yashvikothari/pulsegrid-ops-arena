import { useState } from 'react';
import { Quiz } from '../../components/quiz/Quiz';
import { Card } from '../../components/ui/Card';
import { useProgressStore } from '../../store/progressStore';
import type { BlastScenario } from '../../types/content';
import { MiniTopology } from './MiniTopology';

/** Blast Radius Predictor (task 17.2, R8). */
export function BlastDrill({ scenario }: { scenario: BlastScenario }) {
  const prior = useProgressStore((s) => s.drillResults[scenario.id]);
  const recordDrill = useProgressStore((s) => s.recordDrill);
  const [revealed, setRevealed] = useState(!!prior?.correct);
  const [attempts, setAttempts] = useState(0);
  return (
    <div className="space-y-4">
      <Card className="space-y-3">
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Setup</h3>
          <p className="text-sm text-slate-200">{scenario.setup}</p>
        </section>
        <section>
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Proposed change
          </h3>
          <p className="break-words rounded-lg bg-slate-950 p-2 font-mono text-xs text-amber-200 ring-1 ring-slate-800">
            {scenario.action}
          </p>
        </section>
      </Card>
      <Card>
        <Quiz
          key={scenario.id}
          id={scenario.id}
          question={scenario.question}
          initialAnswerId={prior?.correct ? scenario.question.correctId : undefined}
          onAnswered={(correct) => {
            const mistakes = attempts + (correct ? 0 : 1);
            setAttempts(mistakes);
            setRevealed(true);
            if (correct) recordDrill(scenario.id, true, mistakes);
            else if (!prior) recordDrill(scenario.id, false, mistakes);
          }}
        />
      </Card>
      {revealed && (
        <Card className="space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">
            Blast radius
          </h3>
          <MiniTopology affected={scenario.affected} />
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wide text-emerald-400">
              Safer alternative
            </h3>
            <p className="text-sm text-slate-200">{scenario.saferAlternative}</p>
          </section>
        </Card>
      )}
    </div>
  );
}
