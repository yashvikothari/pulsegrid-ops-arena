import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_FIX, FIXTURE_MISSION, FIXTURE_PATH } from '../../../tests/helpers/fixtureMission';
import { advance } from '../../../tests/helpers/sim';
import { registerMission } from '../../data/missions';
import { reduce } from '../actions/reducer';
import { runScript } from './replay';
import { elapsedSec, STREAK_TICKS } from './runtime';
import { buildPostmortem, formatClock, postmortemMarkdown, rank } from './scoring';
import { createMissionWorld, WARMUP_TICKS } from './setup';

/** A mission World right after Start incident. */
function started() {
  const { world } = createMissionWorld(FIXTURE_MISSION, 7);
  return reduce(world, { type: 'mission/begin' }, { source: 'ui' }).world;
}

let unregister = () => {};
beforeAll(() => {
  unregister = registerMission(FIXTURE_MISSION);
});
afterAll(() => unregister());

describe('rank (R20.3)', () => {
  const base = { mttrSec: 60, parSec: 60, antiPatterns: 0, checkpointCorrect: true, l3Used: 0 };
  it('S needs par, no anti-patterns, a correct checkpoint, and no Level 3 hints', () => {
    expect(rank(base)).toBe('S');
    expect(rank({ ...base, mttrSec: 61 })).toBe('A');
    expect(rank({ ...base, l3Used: 1 })).toBe('A');
    expect(rank({ ...base, antiPatterns: 1 })).toBe('A');
  });
  it('A allows up to 2 × par and one anti-pattern', () => {
    expect(rank({ ...base, mttrSec: 120, antiPatterns: 1 })).toBe('A');
    expect(rank({ ...base, mttrSec: 121 })).toBe('B');
    expect(rank({ ...base, antiPatterns: 2 })).toBe('B');
  });
  it('a wrong checkpoint is always B', () => {
    expect(rank({ ...base, checkpointCorrect: false })).toBe('B');
  });
  it('formats the clock as mm:ss', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(605)).toBe('10:05');
  });
});

describe('mission setup', () => {
  it('starts at the briefing after a warm-up, with an empty learner log', () => {
    const { world, snapshots } = createMissionWorld(FIXTURE_MISSION, 7);
    expect(world.mission?.status).toBe('briefing');
    expect(world.tick).toBe(WARMUP_TICKS);
    expect(snapshots).toHaveLength(WARMUP_TICKS);
    expect(world.actionLog).toEqual([]);
  });

  it('does not run the clock or evaluate objectives before Start incident', () => {
    const { world } = createMissionWorld(FIXTURE_MISSION, 7);
    const w = advance(world, 3);
    expect(w.mission?.streaks).toEqual({});
    expect(elapsedSec(w)).toBe(0);
  });
});

describe('objective streaks (R16.5)', () => {
  it('needs 3 consecutive passing ticks, and a failure resets the streak', () => {
    let w = started();
    w = reduce(
      w,
      { type: 'argo/setPolicy', app: 'pulse-web-stage', selfHeal: false },
      { source: 'ui' },
    ).world;
    w = reduce(
      w,
      { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 3 },
      { source: 'ui' },
    ).world;
    w = advance(w, 3); // new pod schedules and becomes ready
    const streakAfterReady = w.mission?.streaks['replicas'] ?? 0;
    expect(streakAfterReady).toBeGreaterThan(0);
    expect(streakAfterReady).toBeLessThan(STREAK_TICKS);
    expect(w.mission?.status).toBe('active');
    w = reduce(
      w,
      { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 2 },
      { source: 'ui' },
    ).world;
    w = advance(w, 1);
    expect(w.mission?.streaks['replicas']).toBe(0);
  });

  it('opens the checkpoint once every objective is met and stops the clock', () => {
    let w = started();
    w = reduce(
      w,
      { type: 'git/commitAndPush', path: FIXTURE_PATH, content: FIXTURE_FIX, message: 'scale' },
      { source: 'ui' },
    ).world;
    w = advance(w, 10);
    expect(w.mission?.status).toBe('checkpoint');
    const mttr = elapsedSec(w);
    expect(mttr).toBeGreaterThan(0);
    w = advance(w, 5);
    expect(elapsedSec(w)).toBe(mttr);
    expect(w.events.some((e) => e.reason === 'ObjectiveMet')).toBe(true);
  });
});

describe('anti-patterns, hints, and abandon', () => {
  it('flags an anti-pattern from the learner log and keeps the first detection tick', () => {
    let w = started();
    w = reduce(
      w,
      { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 3 },
      { source: 'cli', raw: 'kubectl scale' },
    ).world;
    w = advance(w, 1);
    const at = w.mission?.antiPatterns['imperative-scale'];
    expect(at).toBeDefined();
    w = advance(w, 2);
    expect(w.mission?.antiPatterns['imperative-scale']).toBe(at);
    expect(w.events.some((e) => e.reason === 'AntiPattern')).toBe(true);
  });

  it('ignores system actions such as fault injection', () => {
    let w = started();
    w = reduce(
      w,
      { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 3 },
      { source: 'system' },
    ).world;
    w = advance(w, 1);
    expect(w.mission?.antiPatterns).toEqual({});
  });

  it('records hint tiers in order', () => {
    let w = started();
    expect(
      reduce(w, { type: 'mission/revealHint', objectiveId: 'replicas', tier: 2 }, { source: 'ui' })
        .result.ok,
    ).toBe(false);
    w = reduce(
      w,
      { type: 'mission/revealHint', objectiveId: 'replicas', tier: 1 },
      { source: 'ui' },
    ).world;
    w = reduce(
      w,
      { type: 'mission/revealHint', objectiveId: 'replicas', tier: 2 },
      { source: 'ui' },
    ).world;
    expect(w.mission?.hintsUsed['replicas']).toBe(2);
    expect(
      reduce(w, { type: 'mission/revealHint', objectiveId: 'nope', tier: 1 }, { source: 'ui' })
        .result.ok,
    ).toBe(false);
  });

  it('abandon ends the mission without a rank (R16.7)', () => {
    let w = started();
    w = reduce(w, { type: 'mission/abandon' }, { source: 'ui' }).world;
    expect(w.mission?.status).toBe('abandoned');
    expect(
      reduce(w, { type: 'mission/answerCheckpoint', optionId: 'git' }, { source: 'ui' }).result.ok,
    ).toBe(false);
    w = advance(w, 3);
    expect(w.mission?.streaks).toEqual({});
  });
});

describe('replay harness and postmortem (R22.4, R20.2)', () => {
  it('replays the solution script to an S rank', () => {
    const r = runScript(FIXTURE_MISSION, FIXTURE_MISSION.solutionScript);
    expect(r.errors).toEqual([]);
    expect(r.world.mission?.status).toBe('complete');
    expect(r.postmortem?.rank).toBe('S');
    expect(r.postmortem?.antiPatternsAvoided).toEqual(['Scaled with kubectl']);
    expect(r.postmortem?.credits).toEqual(['Fixed it through git']);
    expect(r.transcript[0]).toBe('$ argocd app get pulse-web-stage');
  });

  it('a trap script triggers the anti-pattern and lowers the rank', () => {
    const r = runScript(FIXTURE_MISSION, [
      'kubectl --context=stage scale deploy/pulse-web --replicas=3',
      ...FIXTURE_MISSION.solutionScript,
    ]);
    expect(r.postmortem?.antiPatternsCommitted.map((a) => a.label)).toEqual([
      'Scaled with kubectl',
    ]);
    expect(r.postmortem?.rank).toBe('A');
  });

  it('a wrong checkpoint answer is recorded as incorrect', () => {
    const r = runScript(FIXTURE_MISSION, FIXTURE_MISSION.solutionScript, {
      checkpointOptionId: 'luck',
    });
    expect(r.world.mission?.checkpoint).toEqual({ optionId: 'luck', correct: false });
    expect(r.postmortem?.rank).toBe('B');
  });

  it('builds a timeline and Markdown export', () => {
    const r = runScript(FIXTURE_MISSION, FIXTURE_MISSION.solutionScript);
    const pm = r.postmortem ?? buildPostmortem(FIXTURE_MISSION, r.world);
    expect(pm.timeline.map((t) => t.kind)).toEqual(['action', 'objective']);
    expect(pm.timeline[0]?.text).toContain('Commit & Push: scale stage pulse-web to 3');
    const md = postmortemMarkdown(pm);
    expect(md).toContain('# Postmortem: Fixture: scale stage pulse-web');
    expect(md).toContain('**Rank:** S');
    expect(md).toContain('## Anti-patterns avoided\n- Scaled with kubectl');
  });
});
