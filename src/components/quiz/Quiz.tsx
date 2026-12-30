import { Check, X } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '../../lib/cn';
import type { QuizQuestion } from '../../types/content';
import { ConnectedHintLadder } from '../hints/HintLadder';

export interface QuizProps {
  /** Stable id, also used as the hint-usage key. */
  id: string;
  question: QuizQuestion;
  onAnswered?: (correct: boolean, optionId: string) => void;
  showHints?: boolean;
  initialAnswerId?: string;
  /** Allow another attempt after a wrong answer (off for graded checkpoints). */
  allowRetry?: boolean;
}

/** Single-choice question. After answering, every option shows its explanation (R6.5, R8.3). */
export function Quiz({
  id,
  question,
  onAnswered,
  showHints = true,
  initialAnswerId,
  allowRetry = true,
}: QuizProps) {
  const [answerId, setAnswerId] = useState<string | undefined>(initialAnswerId);
  const promptId = useId();
  const answered = answerId !== undefined;
  const correct = answerId === question.correctId;

  const choose = (optionId: string) => {
    if (answered) return;
    setAnswerId(optionId);
    onAnswered?.(optionId === question.correctId, optionId);
  };

  return (
    <div className="space-y-3">
      <p id={promptId} className="font-medium text-slate-100">
        {question.prompt}
      </p>
      <div role="radiogroup" aria-labelledby={promptId} className="space-y-2">
        {question.options.map((o) => {
          const isCorrect = o.id === question.correctId;
          const isChosen = o.id === answerId;
          return (
            <div key={o.id}>
              <button
                type="button"
                role="radio"
                aria-checked={isChosen}
                aria-disabled={answered}
                onClick={() => choose(o.id)}
                className={cn(
                  'flex min-h-11 w-full items-start gap-2 rounded-lg px-3 py-2 text-left text-sm ring-1 ring-inset',
                  !answered && 'text-slate-100 ring-slate-700 hover:bg-slate-800',
                  answered && isCorrect && 'bg-emerald-950/50 text-emerald-100 ring-emerald-700',
                  answered &&
                    !isCorrect &&
                    isChosen &&
                    'bg-rose-950/50 text-rose-100 ring-rose-700',
                  answered && !isCorrect && !isChosen && 'text-slate-300 ring-slate-800',
                )}
              >
                {answered &&
                  (isCorrect ? (
                    <Check size={16} className="mt-0.5 shrink-0" aria-label="Correct answer" />
                  ) : (
                    <X size={16} className="mt-0.5 shrink-0" aria-label="Incorrect" />
                  ))}
                <span>{o.text}</span>
              </button>
              {answered && <p className="mt-1 px-3 text-xs text-slate-400">{o.explanation}</p>}
            </div>
          );
        })}
      </div>
      {answered && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p
            role="status"
            className={cn('text-sm font-semibold', correct ? 'text-emerald-300' : 'text-rose-300')}
          >
            {correct
              ? 'Correct.'
              : allowRetry
                ? 'Not quite. Read the explanations, then try again.'
                : 'Not quite. Read why each option is right or wrong.'}
          </p>
          {!correct && allowRetry && (
            <button
              type="button"
              onClick={() => setAnswerId(undefined)}
              className="min-h-11 rounded-lg px-3 text-sm text-cyan-300 hover:bg-slate-800"
            >
              Try again
            </button>
          )}
        </div>
      )}
      {showHints && !correct && (
        <ConnectedHintLadder itemId={`quiz:${id}`} hints={question.hints} />
      )}
    </div>
  );
}
