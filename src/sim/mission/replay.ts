/**
 * Headless mission replay (task 14.5, R22.4). Script lines are CLI commands, `tick [n]`,
 * or `ui:{json action}`. Each command is followed by one tick, like a learner pausing to look.
 */
import { produce } from 'immer';
import type { Mission } from '../../data/missions';
import { execute } from '../../cli/execute';
import { reduce } from '../actions/reducer';
import type { Action } from '../actions/types';
import { completeAllSyncs } from '../controllers/argocd';
import { tick } from '../engine/tick';
import type { World } from '../world/types';
import { createMissionWorld } from './setup';
import { buildPostmortem, type Postmortem } from './scoring';

export interface ReplayOptions {
  seed?: number;
  /** Extra ticks allowed after the script for objectives to settle. */
  settleTicks?: number;
  /** Checkpoint answer. Defaults to the correct option. */
  checkpointOptionId?: string;
}

export interface ReplayResult {
  world: World;
  transcript: string[];
  postmortem?: Postmortem;
  errors: string[];
}

function step(w: World): World {
  return produce(tick(w), (d) => completeAllSyncs(d));
}

export function runScript(
  def: Mission,
  lines: readonly string[],
  opts: ReplayOptions = {},
): ReplayResult {
  let w = createMissionWorld(def, opts.seed ?? 1234).world;
  const transcript: string[] = [];
  const errors: string[] = [];
  const begin = reduce(w, { type: 'mission/begin' }, { source: 'ui' });
  w = begin.world;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const tickMatch = /^tick(?:\s+(\d+))?$/.exec(line);
    if (tickMatch) {
      const n = Number(tickMatch[1] ?? 1);
      for (let i = 0; i < n; i++) w = step(w);
      continue;
    }
    if (line.startsWith('ui:')) {
      const r = reduce(w, JSON.parse(line.slice(3)) as Action, { source: 'ui' });
      if (!r.result.ok) errors.push(`${line}: ${r.result.error}`);
      w = r.world;
    } else {
      const r = execute(w, line);
      transcript.push(`$ ${line}`, ...r.lines.map((l) => l.text));
      if (r.lines.some((l) => l.tone === 'err'))
        errors.push(`${line}: ${r.lines.find((l) => l.tone === 'err')?.text ?? ''}`);
      w = r.world;
    }
    w = step(w);
  }
  for (let i = 0; i < (opts.settleTicks ?? 20) && w.mission?.status === 'active'; i++) w = step(w);
  if (w.mission?.status === 'checkpoint') {
    const optionId = opts.checkpointOptionId ?? def.checkpoint.correctId;
    w = reduce(w, { type: 'mission/answerCheckpoint', optionId }, { source: 'ui' }).world;
  }
  return {
    world: w,
    transcript,
    errors,
    ...(w.mission?.status === 'complete' ? { postmortem: buildPostmortem(def, w) } : {}),
  };
}
