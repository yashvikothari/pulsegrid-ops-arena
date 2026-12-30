/** Pure helpers over the simulated GitOps repository (design.md §10). */
import { shortSha } from './hash';
import type { Commit, World } from './types';

type Git = World['git'];

export function findCommit(git: Git, sha: string): Commit | undefined {
  const s = sha.trim().toLowerCase();
  if (s.length < 4) return undefined;
  return git.commits.find((c) => c.sha === s || c.sha.startsWith(s));
}

/** Commits from root to `sha`, oldest first. */
export function ancestry(git: Git, sha: string): Commit[] {
  const bySha = new Map(git.commits.map((c) => [c.sha, c]));
  const chain: Commit[] = [];
  let cur = bySha.get(sha);
  const guard = new Set<string>();
  while (cur && !guard.has(cur.sha)) {
    guard.add(cur.sha);
    chain.push(cur);
    cur = cur.parent ? bySha.get(cur.parent) : undefined;
  }
  return chain.reverse();
}

export function isAncestor(git: Git, ancestor: string, of: string): boolean {
  return ancestry(git, of).some((c) => c.sha === ancestor);
}

/** File tree (path → content) at a commit. */
export function treeAt(git: Git, sha: string): Record<string, string> {
  const tree: Record<string, string> = {};
  for (const c of ancestry(git, sha)) Object.assign(tree, c.changes);
  return tree;
}

const fileCache = new Map<string, string | undefined>();
const FILE_CACHE_MAX = 4000;

/**
 * File content at a commit. History is append-only and commits never change, so the
 * (commit count, sha, path) triple identifies the answer and can be cached.
 */
export function fileAt(git: Git, sha: string, path: string): string | undefined {
  const key = `${git.commits.length}|${git.commits[git.commits.length - 1]?.sha ?? ''}|${sha}|${path}`;
  if (fileCache.has(key)) return fileCache.get(key);
  const chain = ancestry(git, sha);
  let found: string | undefined;
  for (let i = chain.length - 1; i >= 0; i--) {
    const content = chain[i]?.changes[path];
    if (content !== undefined) {
      found = content;
      break;
    }
  }
  if (fileCache.size >= FILE_CACHE_MAX) fileCache.clear();
  fileCache.set(key, found);
  return found;
}

/** Working copy: HEAD tree plus uncommitted edits. */
export function workingFile(git: Git, path: string): string | undefined {
  return git.workingTree[path] ?? fileAt(git, git.localHead, path);
}

/** Files whose working copy differs from HEAD. */
export function modifiedFiles(git: Git): string[] {
  return Object.keys(git.workingTree)
    .filter((p) => git.workingTree[p] !== fileAt(git, git.localHead, p))
    .sort();
}

export function makeCommit(
  parent: string | null,
  message: string,
  author: string,
  tick: number,
  changes: Record<string, string>,
  sha?: string,
): Commit {
  const id = sha ?? shortSha(`${parent}\n${message}\n${tick}\n${JSON.stringify(changes)}`);
  return { sha: id, parent, message, author, tick, changes };
}

/** Commits on `from` that are not ancestors of `base` (newest last). */
export function commitsAhead(git: Git, from: string, base: string): Commit[] {
  const baseSet = new Set(ancestry(git, base).map((c) => c.sha));
  return ancestry(git, from).filter((c) => !baseSet.has(c.sha));
}

export type RevertCheck =
  { ok: true; changes: Record<string, string>; commit: Commit } | { ok: false; error: string };

/** Builds the inverse patch for `sha` against HEAD (file-level, like a clean `git revert`). */
export function planRevert(git: Git, sha: string): RevertCheck {
  const commit = findCommit(git, sha);
  if (!commit) return { ok: false, error: `fatal: bad revision '${sha}'` };
  if (!isAncestor(git, commit.sha, git.localHead)) {
    return { ok: false, error: `fatal: commit ${commit.sha} is not on the current branch` };
  }
  if (!commit.parent) return { ok: false, error: 'error: cannot revert the root commit' };
  const changes: Record<string, string> = {};
  for (const [path, content] of Object.entries(commit.changes)) {
    const head = fileAt(git, git.localHead, path);
    if (head !== content) {
      return {
        ok: false,
        error: `error: could not revert ${commit.sha}... ${commit.message}\nhint: ${path} changed after this commit. Revert the later commit first.`,
      };
    }
    const before = fileAt(git, commit.parent, path);
    if (before !== undefined) changes[path] = before;
  }
  return { ok: true, changes, commit };
}

export type DiffLine = { op: ' ' | '+' | '-'; text: string };

/** Line diff using LCS. Inputs are small (values files), so O(n·m) is fine. */
export function diffLines(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  if (x[x.length - 1] === '') x.pop();
  if (y[y.length - 1] === '') y.pop();
  const n = x.length;
  const m = y.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] = x[i] === y[j] ? dp[i + 1]![j + 1]! + 1 : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) {
      out.push({ op: ' ', text: x[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      out.push({ op: '-', text: x[i++]! });
    } else {
      out.push({ op: '+', text: y[j++]! });
    }
  }
  while (i < n) out.push({ op: '-', text: x[i++]! });
  while (j < m) out.push({ op: '+', text: y[j++]! });
  return out;
}

/** Unified-diff style text with up to `context` unchanged lines around changes. */
export function unifiedDiff(path: string, a: string, b: string, context = 2): string[] {
  const lines = diffLines(a, b);
  if (!lines.some((l) => l.op !== ' ')) return [];
  const keep = new Set<number>();
  lines.forEach((l, idx) => {
    if (l.op === ' ') return;
    for (let k = Math.max(0, idx - context); k <= Math.min(lines.length - 1, idx + context); k++)
      keep.add(k);
  });
  const out = [`--- a/${path}`, `+++ b/${path}`];
  let last = -1;
  lines.forEach((l, idx) => {
    if (!keep.has(idx)) return;
    if (last !== -1 && idx !== last + 1) out.push('@@');
    out.push(`${l.op}${l.text}`);
    last = idx;
  });
  return out;
}
