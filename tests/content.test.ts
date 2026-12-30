import { describe, expect, it } from 'vitest';
import { blastScenarios, commandDrills, concepts, tracerScenarios } from '../src/data/content';
import { listMissions } from '../src/data/missions';
import { findDuplicateIds, validateHintSet, validateQuiz } from '../src/data/validate';
import { MAP_NODES, PILLARS, type QuizQuestion } from '../src/types/content';

const goodHints = {
  l1: 'Look at the edge.',
  l2: 'Caches key on URL.',
  l3: { text: 'Run curl -I', why: 'Shows x-cache.' },
};

/** Concept counts per pillar (requirements Appendix A). */
const PILLAR_COUNTS = { edge: 8, k8s: 6, gitops: 5, data: 4, obs: 4 } as const;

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

describe('Lab concepts (R6, Appendix A)', () => {
  it('covers every pillar with the required number of concepts', () => {
    for (const p of PILLARS)
      expect(concepts.filter((c) => c.pillar === p.id)).toHaveLength(PILLAR_COUNTS[p.id]);
  });

  it('has well-formed diagrams, quiz options, and links', () => {
    const drillIds = new Set(
      [...tracerScenarios, ...blastScenarios, ...commandDrills].map((d) => d.id),
    );
    const missionIds = new Set(listMissions().map((m) => m.id));
    for (const c of concepts) {
      const where = `concept ${c.id}`;
      expect(c.id.startsWith(`${c.pillar}.`), where).toBe(true);
      expect(c.mentalModel.split(/\s+/).length, where).toBeLessThanOrEqual(130);
      const ids = new Set(c.diagram.steps.map((s) => s.id));
      expect(c.diagram.steps.length, where).toBeGreaterThanOrEqual(2);
      for (const d of c.diagram.broken.down ?? [])
        expect(ids.has(d), `${where} down ${d}`).toBe(true);
      for (const k of Object.keys(c.diagram.broken.sub ?? {}))
        expect(ids.has(k), `${where} sub ${k}`).toBe(true);
      for (const i of c.diagram.broken.cut ?? [])
        expect(i >= 0 && i < c.diagram.steps.length - 1, `${where} cut ${i}`).toBe(true);
      expect(
        (c.diagram.broken.down?.length ?? 0) +
          (c.diagram.broken.cut?.length ?? 0) +
          Object.keys(c.diagram.broken.sub ?? {}).length,
        `${where} broken state changes nothing`,
      ).toBeGreaterThan(0);
      if (c.diagram.links)
        expect(c.diagram.links.length, `${where} links`).toBe(c.diagram.steps.length - 1);
      expect(c.check.options.length, where).toBeGreaterThanOrEqual(3);
      for (const l of c.links.drills)
        expect(drillIds.has(l), `${where} links unknown drill ${l}`).toBe(true);
      for (const l of c.links.missions)
        expect(missionIds.has(l), `${where} links unknown mission ${l}`).toBe(true);
    }
  });
});

describe('drills (R7–R9)', () => {
  it('has 10 tracer, 15 blast, and 12 command drills', () => {
    expect(tracerScenarios).toHaveLength(10);
    expect(blastScenarios).toHaveLength(15);
    expect(commandDrills).toHaveLength(12);
  });

  it('tracer paths only use defined hops and have at least two distractors', () => {
    for (const t of tracerScenarios) {
      const hops = new Set(Object.keys(t.hops));
      expect(t.variants.length, t.id).toBeGreaterThanOrEqual(1);
      for (const v of t.variants)
        for (const h of v.path)
          expect(hops.has(h), `${t.id}/${v.id} uses unknown hop ${h}`).toBe(true);
      expect(t.distractors.length, t.id).toBeGreaterThanOrEqual(2);
      const onPath = new Set(t.variants.flatMap((v) => v.path));
      for (const d of t.distractors) {
        expect(hops.has(d.hop), `${t.id} distractor ${d.hop}`).toBe(true);
        expect(onPath.has(d.hop), `${t.id} distractor ${d.hop} is on a path`).toBe(false);
        expect(d.feedback.trim().length, t.id).toBeGreaterThan(20);
      }
      for (const k of Object.keys(t.wrongOrderFeedback))
        expect(hops.has(k), `${t.id} wrongOrderFeedback ${k}`).toBe(true);
    }
  });

  it('blast scenarios highlight real map nodes and offer a safer alternative', () => {
    for (const b of blastScenarios) {
      expect(b.affected.length, b.id).toBeGreaterThan(0);
      for (const n of b.affected) expect(MAP_NODES, b.id).toContain(n);
      expect(b.saferAlternative.trim().length, b.id).toBeGreaterThan(20);
      expect(b.question.options.length, b.id).toBeGreaterThanOrEqual(3);
      expect(b.question.options.length, b.id).toBeLessThanOrEqual(4);
    }
  });
});
