import { describe, expect, it } from 'vitest';
import { blastScenarios, commandDrills, concepts, tracerScenarios } from '../src/data/content';
import { findDuplicateIds, validateHintSet, validateQuiz } from '../src/data/validate';
import type { QuizQuestion } from '../src/types/content';

const goodHints = {
  l1: 'Look at the edge.',
  l2: 'Caches key on URL.',
  l3: { text: 'Run curl -I', why: 'Shows x-cache.' },
};

describe('content validators', () => {
  it('rejects a hint set with an empty tier', () => {
    expect(validateHintSet({ ...goodHints, l2: ' ' }, 'x')).toEqual([
      'x: L2 (First-Principles Clue) is empty',
    ]);
    expect(validateHintSet({ ...goodHints, l3: { text: 'a', why: '' } }, 'x')).toHaveLength(1);
    expect(validateHintSet(goodHints, 'x')).toEqual([]);
  });

  it('rejects a quiz with a missing correct option or explanation', () => {
    const q: QuizQuestion = {
      prompt: 'Why?',
      correctId: 'c',
      options: [
        { id: 'a', text: 'A', explanation: 'no' },
        { id: 'b', text: 'B', explanation: '' },
      ],
      hints: goodHints,
    };
    const issues = validateQuiz(q, 'q');
    expect(issues).toContain('q: option "b" has no explanation');
    expect(issues).toContain('q: correctId "c" is not an option');
  });
});

describe('registered content (R5.1)', () => {
  it('has unique ids per content type', () => {
    for (const list of [concepts, tracerScenarios, blastScenarios, commandDrills]) {
      expect(findDuplicateIds(list)).toEqual([]);
    }
  });

  it('has complete hints and quiz explanations everywhere', () => {
    const issues = [
      ...concepts.flatMap((c) => validateQuiz(c.check, `concept ${c.id}`)),
      ...tracerScenarios.flatMap((t) => validateHintSet(t.hints, `tracer ${t.id}`)),
      ...blastScenarios.flatMap((b) => validateQuiz(b.question, `blast ${b.id}`)),
      ...commandDrills.flatMap((d) => validateHintSet(d.hints, `drill ${d.id}`)),
    ];
    expect(issues).toEqual([]);
  });
});
