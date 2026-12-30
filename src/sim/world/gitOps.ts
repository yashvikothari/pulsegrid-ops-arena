/** Mutating git operations on a World draft. Read-only helpers live in git.ts. */
import { pushEvent } from './events';
import { commitsAhead, isAncestor, makeCommit } from './git';
import type { World } from './types';

export const LEARNER_AUTHOR = 'you <oncall@dev.pulsegrid.sim>';
export const SYSTEM_AUTHOR = 'ops-automation <automation@dev.pulsegrid.sim>';

export type GitResult = { ok: true; message: string } | { ok: false; error: string };

export function commitLocal(
  w: World,
  changes: Record<string, string>,
  message: string,
  author = LEARNER_AUTHOR,
  sha?: string,
): string {
  const c = makeCommit(w.git.localHead, message, author, w.tick, changes, sha);
  w.git.commits.push(c);
  w.git.localHead = c.sha;
  for (const p of Object.keys(changes)) delete w.git.workingTree[p];
  pushEvent(w, {
    level: 'info',
    source: 'git',
    reason: 'Commit',
    object: `commit/${c.sha}`,
    message: `${c.sha} ${message}`,
  });
  return c.sha;
}

export function push(w: World): GitResult {
  const g = w.git;
  if (g.localHead === g.remoteHead) return { ok: true, message: 'Everything up-to-date' };
  if (!isAncestor(g, g.remoteHead, g.localHead)) {
    return {
      ok: false,
      error:
        " ! [rejected]        main -> main (fetch first)\nerror: failed to push some refs. The remote has commits you do not have.\nhint: run 'git pull' to rebase your commits on top, then push again.",
    };
  }
  const from = g.remoteHead;
  g.remoteHead = g.localHead;
  pushEvent(w, {
    level: 'info',
    source: 'git',
    reason: 'Push',
    object: 'branch/main',
    message: `pushed ${from}..${g.localHead} to origin/main`,
  });
  return { ok: true, message: `   ${from}..${g.localHead}  main -> main` };
}

/** Fast-forwards, or rebases local commits onto origin/main (file-level, last write wins). */
export function pull(w: World): GitResult {
  const g = w.git;
  if (isAncestor(g, g.remoteHead, g.localHead)) return { ok: true, message: 'Already up to date.' };
  if (isAncestor(g, g.localHead, g.remoteHead)) {
    g.localHead = g.remoteHead;
    return { ok: true, message: `Fast-forward to ${g.remoteHead}` };
  }
  const local = commitsAhead(g, g.localHead, g.remoteHead);
  let head = g.remoteHead;
  for (const c of local) {
    const replay = makeCommit(head, c.message, c.author, w.tick, c.changes);
    g.commits.push(replay);
    head = replay.sha;
  }
  g.localHead = head;
  return { ok: true, message: `Successfully rebased ${local.length} commit(s) onto origin/main.` };
}

/** A commit pushed by automation (used by sandbox faults and mission setup). */
export function systemCommit(
  w: World,
  changes: Record<string, string>,
  message: string,
  author = SYSTEM_AUTHOR,
  sha?: string,
): string {
  const c = makeCommit(w.git.remoteHead, message, author, w.tick, changes, sha);
  w.git.commits.push(c);
  const wasInSync = w.git.localHead === w.git.remoteHead;
  w.git.remoteHead = c.sha;
  if (wasInSync) w.git.localHead = c.sha;
  pushEvent(w, {
    level: 'info',
    source: 'git',
    reason: 'Push',
    object: `commit/${c.sha}`,
    message: `${author.split(' ')[0]} pushed ${c.sha} ${message}`,
  });
  return c.sha;
}
