/** Rank and postmortem (task 14.2, R20.2, R20.3, R20.5). */
import type { Mission } from '../../data/missions';
import type { Rank } from '../../store/schema';
import type { ActionLogEntry, World } from '../world/types';
import { elapsedSec, learnerLog, SECONDS_PER_TICK } from './runtime';

export interface RankInput {
  mttrSec: number;
  parSec: number;
  antiPatterns: number;
  checkpointCorrect: boolean;
  l3Used: number;
}

/**
 * S: within par, no anti-patterns, checkpoint correct, no Level 3 hints.
 * A: within 2 × par, at most one anti-pattern, checkpoint correct.
 * B: any other completed mission.
 */
export function rank(r: RankInput): Rank {
  if (r.mttrSec <= r.parSec && r.antiPatterns === 0 && r.checkpointCorrect && r.l3Used === 0)
    return 'S';
  if (r.mttrSec <= 2 * r.parSec && r.antiPatterns <= 1 && r.checkpointCorrect) return 'A';
  return 'B';
}

export function formatClock(sec: number): string {
  const s = Math.max(0, Math.round(sec));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export interface TimelineEntry {
  at: string;
  text: string;
  kind: 'action' | 'objective' | 'flag';
}

export interface Postmortem {
  missionId: string;
  title: string;
  mttrSec: number;
  parSec: number;
  rank: Rank;
  checkpointCorrect: boolean;
  hints: { l1: number; l2: number; l3: number };
  antiPatternsCommitted: { label: string; why: string }[];
  antiPatternsAvoided: string[];
  timeline: TimelineEntry[];
  rootCause: string;
  contributing: string[];
  credits: string[];
  lessons: string[];
}

const SIGNIFICANT =
  /^(git\/(push|commitAndPush|revert)|argo\/(sync|setPolicy)|rollouts\/|edge\/|kube\/(scale|setImage|patchResources|rolloutUndo|deleteNetworkPolicy|deletePod)|db\/vacuum|s3\/)/;

function describe(e: ActionLogEntry): string {
  if (e.raw) return e.raw;
  const a = e.action as Record<string, unknown>;
  switch (e.type) {
    case 'git/commitAndPush':
      return `Commit & Push: ${String(a['message'] ?? '')} (${String(a['path'] ?? '')})`;
    case 'edge/update':
      return `Edge config: ${JSON.stringify(a['patch'])}`;
    case 'edge/wafRule':
      return `WAF ${String(a['id'])}: ${a['mode'] ? `mode ${String(a['mode'])}` : ''}${a['addException'] ? ` exception ${String(a['addException'])}` : ''}`.trim();
    case 'argo/setPolicy':
      return `ArgoCD ${String(a['app'])}: ${a['autoSync'] !== undefined ? `autoSync=${String(a['autoSync'])} ` : ''}${a['selfHeal'] !== undefined ? `selfHeal=${String(a['selfHeal'])}` : ''}`.trim();
    case 'argo/sync':
      return `ArgoCD sync ${String(a['app'])}`;
    default:
      return e.type;
  }
}

export function buildPostmortem(def: Mission, w: World): Postmortem {
  const m = w.mission;
  const start = m?.startTick ?? 0;
  const clock = (t: number) => formatClock((t - start) * SECONDS_PER_TICK);
  const log = learnerLog(w);
  const used = Object.values(m?.hintsUsed ?? {});
  const hints = {
    l1: used.filter((t) => t >= 1).length,
    l2: used.filter((t) => t >= 2).length,
    l3: used.filter((t) => t >= 3).length,
  };
  const committedIds = Object.keys(m?.antiPatterns ?? {});
  const committed = def.antiPatterns.filter((a) => committedIds.includes(a.id));
  const mttrSec = elapsedSec(w);
  const checkpointCorrect = m?.checkpoint?.correct ?? false;
  const timeline: (TimelineEntry & { tick: number })[] = [
    ...log
      .filter((e) => SIGNIFICANT.test(e.type))
      .map((e) => ({
        tick: e.tick,
        at: clock(e.tick),
        text: describe(e),
        kind: 'action' as const,
      })),
    ...def.objectives
      .filter((o) => m?.firstMetTick[o.id] !== undefined)
      .map((o) => ({
        tick: m?.firstMetTick[o.id] ?? 0,
        at: clock(m?.firstMetTick[o.id] ?? 0),
        text: `Objective met: ${o.label}`,
        kind: 'objective' as const,
      })),
    ...committed.map((a) => ({
      tick: m?.antiPatterns[a.id] ?? 0,
      at: clock(m?.antiPatterns[a.id] ?? 0),
      text: `Flagged: ${a.label}`,
      kind: 'flag' as const,
    })),
  ];
  timeline.sort((a, b) => a.tick - b.tick);
  return {
    missionId: def.id,
    title: def.title,
    mttrSec,
    parSec: def.parMttrSec,
    rank: rank({
      mttrSec,
      parSec: def.parMttrSec,
      antiPatterns: committed.length,
      checkpointCorrect,
      l3Used: hints.l3,
    }),
    checkpointCorrect,
    hints,
    antiPatternsCommitted: committed.map((a) => ({ label: a.label, why: a.why })),
    antiPatternsAvoided: def.antiPatterns
      .filter((a) => !committedIds.includes(a.id))
      .map((a) => a.label),
    timeline: timeline.map(({ at, text, kind }) => ({ at, text, kind })),
    rootCause: def.postmortem.rootCause,
    contributing: def.postmortem.contributing,
    credits: (def.postmortem.creditActions ?? [])
      .filter((c) => log.some((e) => c.match(e)))
      .map((c) => c.label),
    lessons: def.postmortem.lessons,
  };
}

export function postmortemMarkdown(pm: Postmortem): string {
  const list = (items: string[]) =>
    items.length ? items.map((i) => `- ${i}`).join('\n') : '- None';
  return [
    `# Postmortem: ${pm.title}`,
    '',
    `**Rank:** ${pm.rank}  `,
    `**MTTR:** ${formatClock(pm.mttrSec)} (par ${formatClock(pm.parSec)})  `,
    `**Root cause checkpoint:** ${pm.checkpointCorrect ? 'correct' : 'incorrect'}  `,
    `**Hints used:** L1 ${pm.hints.l1}, L2 ${pm.hints.l2}, L3 ${pm.hints.l3}`,
    '',
    '## Root cause',
    pm.rootCause,
    '',
    '## Contributing factors',
    list(pm.contributing),
    '',
    '## Timeline',
    pm.timeline.length
      ? pm.timeline.map((t) => `- \`${t.at}\` ${t.text}`).join('\n')
      : '- No actions recorded',
    '',
    '## Anti-patterns committed',
    list(pm.antiPatternsCommitted.map((a) => `${a.label}: ${a.why}`)),
    '',
    '## Anti-patterns avoided',
    list(pm.antiPatternsAvoided),
    ...(pm.credits.length ? ['', '## Extra credit', list(pm.credits)] : []),
    '',
    '## Lessons',
    list(pm.lessons),
    '',
  ].join('\n');
}
