import type { HintSet, QuizQuestion } from '../types/content';

/** Returns a list of problems. An empty list means the content is valid. */
export function validateHintSet(h: HintSet | undefined, where: string): string[] {
  if (!h) return [`${where}: missing hint set`];
  const issues: string[] = [];
  if (!h.l1?.trim()) issues.push(`${where}: L1 (Gentle Nudge) is empty`);
  if (!h.l2?.trim()) issues.push(`${where}: L2 (First-Principles Clue) is empty`);
  if (!h.l3?.text?.trim()) issues.push(`${where}: L3 (Exact Step) text is empty`);
  if (!h.l3?.why?.trim()) issues.push(`${where}: L3 (Exact Step) explanation is empty`);
  return issues;
}

export function validateQuiz(q: QuizQuestion, where: string): string[] {
  const issues: string[] = [];
  if (!q.prompt.trim()) issues.push(`${where}: prompt is empty`);
  if (q.options.length < 2) issues.push(`${where}: needs at least 2 options`);
  const ids = new Set<string>();
  for (const o of q.options) {
    if (ids.has(o.id)) issues.push(`${where}: duplicate option id "${o.id}"`);
    ids.add(o.id);
    if (!o.text.trim()) issues.push(`${where}: option "${o.id}" has no text`);
    if (!o.explanation.trim()) issues.push(`${where}: option "${o.id}" has no explanation`);
  }
  if (!ids.has(q.correctId)) issues.push(`${where}: correctId "${q.correctId}" is not an option`);
  issues.push(...validateHintSet(q.hints, `${where} hints`));
  return issues;
}

export function findDuplicateIds(items: { id: string }[]): string[] {
  const seen = new Set<string>();
  const dupes = new Set<string>();
  for (const { id } of items) {
    if (seen.has(id)) dupes.add(id);
    seen.add(id);
  }
  return [...dupes];
}
