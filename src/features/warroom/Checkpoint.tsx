import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { Quiz } from '../../components/quiz/Quiz';
import type { Mission } from '../../data/missions';
import { useSimStore } from '../../store/simStore';

/** First-Principles Root Cause Checkpoint (R20.1). Only the first answer counts. */
export function Checkpoint({ def, onContinue }: { def: Mission; onContinue: () => void }) {
  const runtime = useSimStore((s) => s.world.mission);
  const dispatch = useSimStore((s) => s.dispatch);
  const answered = runtime?.checkpoint ?? null;
  return (
    <Modal
      open
      onClose={() => answered && onContinue()}
      title="Root cause checkpoint"
      footer={
        <div className="flex justify-end">
          <Button variant="primary" disabled={!answered} onClick={onContinue}>
            See postmortem
          </Button>
        </div>
      }
    >
      <p className="mb-3 text-sm text-emerald-300">
        Service restored. Before the postmortem, explain the mechanism.
      </p>
      <Quiz
        id={`checkpoint:${def.id}`}
        question={def.checkpoint}
        allowRetry={false}
        initialAnswerId={answered?.optionId}
        onAnswered={(_, optionId) => dispatch({ type: 'mission/answerCheckpoint', optionId })}
      />
    </Modal>
  );
}
