/** Guided Command Logic drill engine (task 17.3, R9). Pure: builds the World and grades commands. */
import { produce } from 'immer';
import { normalizeCommand } from '../../cli/normalize';
import type { CommandDrill } from '../../types/content';
import { completeAllSyncs } from '../controllers/argocd';
import { tick } from '../engine/tick';
import { faultDef } from '../faults/registry';
import { initialWorld } from '../world/initialWorld';
import type { World } from '../world/types';

export type Drill = CommandDrill<World>;

export function buildDrillWorld(d: Drill, seed = 4242): World {
  let w = produce(initialWorld(seed), (draft) => {
    draft.session.kubeContext = d.context;
    for (const id of d.world.faults ?? []) {
      faultDef(id).inject(draft);
      draft.faults[id] = { since: draft.tick };
    }
    d.world.setup?.(draft);
  });
  for (let i = 0; i < (d.world.ticks ?? 2); i++)
    w = produce(tick(w), (draft) => completeAllSyncs(draft));
  return produce(w, (draft) => {
    draft.actionLog = [];
  });
}

/** The pod `<pod>` stands for: a restarted pod of the subject workload, else its first pod. */
export function subjectPod(d: Drill, w: World): string | undefined {
  if (!d.pod) return undefined;
  const wl = Object.values(w.clusters[d.context].workloads).find((x) => x.name === d.pod?.workload);
  if (!wl) return undefined;
  const sorted = [...wl.pods].sort((a, b) => b.restarts - a.restarts);
  return sorted[0]?.name;
}

export function fillPlaceholders(cmd: string, pod: string | undefined): string {
  return pod ? cmd.replace(/<pod>/g, pod) : cmd;
}

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** True when `input` normalizes to `pattern`. `<any>` matches one token; `<pod>` matches the subject pod. */
export function commandMatches(
  input: string,
  pattern: string,
  context: Drill['context'],
  pod?: string,
): boolean {
  const norm = normalizeCommand(input, { defaultContext: context });
  const pat = normalizeCommand(fillPlaceholders(pattern, pod), { defaultContext: context });
  const re = new RegExp(`^${escape(pat).replace(/<any>/g, '\\S+').replace(/<pod>/g, '\\S+')}$`);
  return re.test(norm);
}

export type Grade = { kind: 'accepted' } | { kind: 'wrong'; why: string } | { kind: 'unknown' };

export function gradeCommand(d: Drill, input: string, w: World): Grade {
  const pod = subjectPod(d, w);
  if (d.accepted.some((p) => commandMatches(input, p, d.context, pod))) return { kind: 'accepted' };
  const wrong = d.wrong.find((x) => commandMatches(input, x.command, d.context, pod));
  return wrong ? { kind: 'wrong', why: wrong.why } : { kind: 'unknown' };
}
