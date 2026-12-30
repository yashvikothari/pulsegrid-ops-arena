/**
 * Generic mission runtime (task 14.1, R16.4–R16.6). Evaluates any MissionDef against the World
 * once per tick: objective streaks, anti-pattern detection, and the all-met transition.
 */
import { getMission, type Mission } from '../../data/missions';
import { pushEvent } from '../world/events';
import type { ActionLogEntry, MissionRuntime, World } from '../world/types';

/** An objective counts as met after its check passes this many ticks in a row (R16.5). */
export const STREAK_TICKS = 3;
export const SECONDS_PER_TICK = 2;

export function newRuntime(id: string): MissionRuntime {
  return {
    id,
    status: 'briefing',
    startTick: null,
    metAtTick: null,
    streaks: {},
    firstMetTick: {},
    hintsUsed: {},
    antiPatterns: {},
    checkpoint: null,
  };
}

/** Learner actions since the incident started (mission bookkeeping actions excluded). */
export function learnerLog(w: World): ActionLogEntry[] {
  const start = w.mission?.startTick;
  if (start === null || start === undefined) return [];
  return w.actionLog.filter(
    (e) =>
      e.tick >= start &&
      (e.source === 'cli' || e.source === 'ui') &&
      !e.type.startsWith('mission/'),
  );
}

export function elapsedSec(w: World): number {
  const m = w.mission;
  if (!m || m.startTick === null) return 0;
  const end = m.metAtTick ?? w.tick;
  return Math.max(0, end - m.startTick) * SECONDS_PER_TICK;
}

export function isObjectiveMet(m: MissionRuntime, objectiveId: string): boolean {
  return (m.streaks[objectiveId] ?? 0) >= STREAK_TICKS;
}

/** Mutates a World draft: one tick of mission evaluation. */
export function evaluateMission(w: World, def: Mission): void {
  const m = w.mission;
  if (!m || m.status !== 'active') return;
  let allMet = true;
  for (const o of def.objectives) {
    let pass = false;
    try {
      pass = o.check(w);
    } catch {
      pass = false;
    }
    m.streaks[o.id] = pass ? (m.streaks[o.id] ?? 0) + 1 : 0;
    const met = (m.streaks[o.id] ?? 0) >= STREAK_TICKS;
    if (met && m.firstMetTick[o.id] === undefined) {
      m.firstMetTick[o.id] = w.tick;
      pushEvent(w, {
        level: 'info',
        source: 'system',
        reason: 'ObjectiveMet',
        message: `Objective met: ${o.label}`,
      });
    }
    if (!met) allMet = false;
  }
  const log = learnerLog(w);
  for (const ap of def.antiPatterns) {
    if (m.antiPatterns[ap.id] !== undefined) continue;
    let hit = false;
    try {
      hit = ap.detect(log, w);
    } catch {
      hit = false;
    }
    if (hit) {
      m.antiPatterns[ap.id] = w.tick;
      pushEvent(w, {
        level: 'warn',
        source: 'system',
        reason: 'AntiPattern',
        message: `Flagged: ${ap.label}. ${ap.why}`,
      });
    }
  }
  if (allMet && def.objectives.length > 0) {
    m.status = 'checkpoint';
    m.metAtTick = w.tick;
    pushEvent(w, {
      level: 'info',
      source: 'system',
      reason: 'IncidentResolved',
      message: 'All objectives met. Answer the root cause checkpoint.',
    });
  }
}

/** The tick pipeline's mission stage. */
export function missionStage(w: World): void {
  if (w.mission?.status !== 'active') return;
  const def = getMission(w.mission.id);
  if (def) evaluateMission(w, def);
}
