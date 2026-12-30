import { describe, expect, it } from 'vitest';
import { act, baseWorld } from '../../../tests/helpers/sim';
import {
  diffLines,
  fileAt,
  findCommit,
  modifiedFiles,
  planRevert,
  treeAt,
  unifiedDiff,
} from './git';
import { valuesPath } from './values';

const API_PROD = valuesPath('pulse-api', 'prod');

describe('git model', () => {
  it('builds the tree at any commit from file-level changes', () => {
    const g = baseWorld().git;
    expect(Object.keys(treeAt(g, g.localHead))).toHaveLength(30);
    expect(fileAt(g, '91ab7f2', API_PROD)).toContain('tag: v2.3.9');
    expect(fileAt(g, 'c58e2d4', API_PROD)).toContain('tag: v2.4.0');
    expect(findCommit(g, 'c58e')?.message).toBe('ci: bump pulse-api prod to v2.4.0');
    expect(findCommit(g, 'zz')).toBeUndefined();
  });

  it('plans a revert as the inverse patch of a commit', () => {
    const g = baseWorld().git;
    const plan = planRevert(g, 'c58e2d4');
    expect(plan.ok).toBe(true);
    if (plan.ok) expect(plan.changes[API_PROD]).toContain('tag: v2.3.9');
    expect(planRevert(g, '3f2a9b1')).toEqual({
      ok: false,
      error: 'error: cannot revert the root commit',
    });
    expect(planRevert(g, 'deadbee')).toMatchObject({ ok: false });
  });

  it('refuses to revert when a later commit changed the same file', () => {
    let w = baseWorld();
    const text =
      fileAt(w.git, w.git.localHead, API_PROD)?.replace('replicaCount: 3', 'replicaCount: 4') ?? '';
    w = act(w, { type: 'git/editFile', path: API_PROD, content: text });
    w = act(w, { type: 'git/commit', message: 'scale pulse-api' });
    const plan = planRevert(w.git, 'c58e2d4');
    expect(plan.ok).toBe(false);
    if (!plan.ok) expect(plan.error).toContain('changed after this commit');
  });

  it('tracks working tree edits', () => {
    let w = baseWorld();
    const head = fileAt(w.git, w.git.localHead, API_PROD) ?? '';
    w = act(w, { type: 'git/editFile', path: API_PROD, content: head + '# note\n' });
    expect(modifiedFiles(w.git)).toEqual([API_PROD]);
    w = act(w, { type: 'git/editFile', path: API_PROD, content: head });
    expect(modifiedFiles(w.git)).toEqual([]);
  });

  it('diffs lines', () => {
    expect(diffLines('a\nb\nc\n', 'a\nB\nc\n')).toEqual([
      { op: ' ', text: 'a' },
      { op: '-', text: 'b' },
      { op: '+', text: 'B' },
      { op: ' ', text: 'c' },
    ]);
    expect(unifiedDiff('f', 'x\n', 'x\n')).toEqual([]);
    expect(unifiedDiff('f', 'a\nb\n', 'a\nc\n')).toEqual(['--- a/f', '+++ b/f', ' a', '-b', '+c']);
  });
});
