/** Request Flow Tracer logic (task 17.1, R7). Pure, so it is unit-tested without React. */
import type { TracerScenario } from '../../types/content';
import { fnv1a } from '../world/hash';

/** Every hop on any path plus distractors, in a stable shuffled order per scenario. */
export function hopBoard(t: TracerScenario): string[] {
  const ids = [
    ...new Set([...t.variants.flatMap((v) => v.path), ...t.distractors.map((d) => d.hop)]),
  ];
  return ids.sort((a, b) => fnv1a(`${t.id}:${a}`) - fnv1a(`${t.id}:${b}`));
}

export type ClickResult =
  { kind: 'advance'; done: boolean } | { kind: 'wrong'; feedback: string } | { kind: 'ignored' };

/** Grades a click on `hop` when `traced` hops of `variant` are already placed. */
export function clickHop(
  t: TracerScenario,
  variantId: string,
  traced: number,
  hop: string,
): ClickResult {
  const v = t.variants.find((x) => x.id === variantId);
  if (!v || traced >= v.path.length) return { kind: 'ignored' };
  if (v.path.slice(0, traced).includes(hop) && v.path[traced] !== hop) return { kind: 'ignored' };
  if (v.path[traced] === hop) return { kind: 'advance', done: traced + 1 === v.path.length };
  const distractor = t.distractors.find((d) => d.hop === hop);
  if (distractor) return { kind: 'wrong', feedback: distractor.feedback };
  const label = t.hops[hop]?.label ?? hop;
  if (v.path.includes(hop)) {
    return {
      kind: 'wrong',
      feedback:
        t.wrongOrderFeedback[hop] ??
        `${label} is on this path, but not yet. Something has to happen before it.`,
    };
  }
  return {
    kind: 'wrong',
    feedback: `${label} is not on the ${v.label} path. ${t.hops[hop]?.explain ?? ''}`.trim(),
  };
}
