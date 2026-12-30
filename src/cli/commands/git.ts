/** `git` against the simulated GitOps repo (task 10.5). Files are edited in the Config tab. */
import { GITOPS_REPO } from '../../data/network';
import {
  ancestry,
  commitsAhead,
  fileAt,
  findCommit,
  modifiedFiles,
  unifiedDiff,
} from '../../sim/world/git';
import type { Commit, World } from '../../sim/world/types';
import { relativeTime } from '../format';
import { flagStr } from '../parse';
import { suggest } from '../suggest';
import { fail, lines, muted, out, type CliContext, type CliResult, type Line } from '../types';

export const GIT_SUBCOMMANDS = [
  'status',
  'log',
  'show',
  'diff',
  'revert',
  'commit',
  'push',
  'pull',
  'add',
  'restore',
  'checkout',
  'remote',
  'fetch',
] as const;

function colorDiff(ls: string[]): Line[] {
  return ls.map((l) => ({
    text: l,
    tone:
      l.startsWith('+++') || l.startsWith('---')
        ? 'muted'
        : l.startsWith('+')
          ? 'ok'
          : l.startsWith('-')
            ? 'err'
            : l === '@@'
              ? 'muted'
              : 'out',
  }));
}

function refs(world: World, c: Commit): string {
  const r: string[] = [];
  if (c.sha === world.git.localHead) r.push('HEAD -> main');
  if (c.sha === world.git.remoteHead) r.push('origin/main');
  return r.length ? ` (${r.join(', ')})` : '';
}

function commitDiff(world: World, c: Commit): string[] {
  return Object.entries(c.changes).flatMap(([path, content]) =>
    unifiedDiff(path, c.parent ? (fileAt(world.git, c.parent, path) ?? '') : '', content),
  );
}

export function gitCommand(ctx: CliContext): CliResult {
  const { world, args: p } = ctx;
  const g = world.git;
  const sub = p.positionals[0];
  switch (sub) {
    case undefined:
      return {
        lines: lines(
          `usage: git <command>\nRepo: ${GITOPS_REPO} (already cloned, branch main)\nCommands: ${GIT_SUBCOMMANDS.join(', ')}`,
        ),
      };
    case 'status': {
      const ahead = commitsAhead(g, g.localHead, g.remoteHead).length;
      const behind = commitsAhead(g, g.remoteHead, g.localHead).length;
      const files = modifiedFiles(g);
      const L: Line[] = [out('On branch main')];
      if (ahead && behind)
        L.push(
          out(
            `Your branch and 'origin/main' have diverged, and have ${ahead} and ${behind} different commits each.`,
          ),
          muted('  (use "git pull" to rebase your commits)'),
        );
      else if (ahead)
        L.push(
          out(`Your branch is ahead of 'origin/main' by ${ahead} commit${ahead > 1 ? 's' : ''}.`),
          muted('  (use "git push" to publish your local commits)'),
        );
      else if (behind)
        L.push(
          out(`Your branch is behind 'origin/main' by ${behind} commit${behind > 1 ? 's' : ''}.`),
          muted('  (use "git pull" to update your local branch)'),
        );
      else L.push(out("Your branch is up to date with 'origin/main'."));
      L.push(out(''));
      if (files.length === 0) L.push(out('nothing to commit, working tree clean'));
      else {
        L.push(out('Changes not staged for commit:'));
        for (const f of files) L.push({ text: `\tmodified:   ${f}`, tone: 'err' });
        L.push(
          muted('  (use "git commit -m <msg>" to commit them; edits come from the Config tab)'),
        );
      }
      return { lines: L };
    }
    case 'log': {
      const n = Number(flagStr(p, 'n', 'max-count') ?? 0) || (p.flags['oneline'] ? 15 : 8);
      const path = p.rest[0];
      let chain = ancestry(g, g.localHead).reverse();
      if (path)
        chain = chain.filter(
          (c) =>
            path in c.changes ||
            (c.parent === null && Object.keys(c.changes).some((k) => k.startsWith(path))),
        );
      chain = chain.slice(0, n);
      if (p.flags['oneline'])
        return {
          lines: chain.map((c) => out(`${c.sha}${refs(world, c)} ${c.message.split('\n')[0]}`)),
        };
      return {
        lines: chain.flatMap((c) => [
          { text: `commit ${c.sha}${refs(world, c)}`, tone: 'warn' as const },
          out(`Author: ${c.author}`),
          out(`Date:   ${relativeTime(world.tick - c.tick)}`),
          out(''),
          out(`    ${c.message}`),
          out(''),
        ]),
      };
    }
    case 'show': {
      const ref = p.positionals[1] ?? 'HEAD';
      const c = ref === 'HEAD' ? findCommit(g, g.localHead) : findCommit(g, ref);
      if (!c) return fail(`fatal: bad revision '${ref}'`);
      return {
        lines: [
          { text: `commit ${c.sha}${refs(world, c)}`, tone: 'warn' },
          out(`Author: ${c.author}`),
          out(`Date:   ${relativeTime(world.tick - c.tick)}`),
          out(''),
          out(`    ${c.message}`),
          out(''),
          ...colorDiff(
            c.parent ? commitDiff(world, c) : [muted('(root commit: all files added)').text],
          ),
        ],
      };
    }
    case 'diff': {
      const files = modifiedFiles(g);
      if (files.length === 0) return { lines: [] };
      return {
        lines: colorDiff(
          files.flatMap((f) =>
            unifiedDiff(f, fileAt(g, g.localHead, f) ?? '', g.workingTree[f] ?? ''),
          ),
        ),
      };
    }
    case 'revert': {
      const sha = p.positionals[1];
      if (!sha) return fail('usage: git revert <commit>');
      return {
        lines: [],
        actions: [{ type: 'git/revert', sha }],
        after: () => [muted('Next: git push, so ArgoCD sees the change.')],
      };
    }
    case 'commit': {
      const message = flagStr(p, 'm', 'message');
      if (!message)
        return fail('error: switch `m` requires a value. Usage: git commit -m "message"');
      return { lines: [], actions: [{ type: 'git/commit', message }] };
    }
    case 'push':
      return { lines: [muted(`To https://${GITOPS_REPO}.git`)], actions: [{ type: 'git/push' }] };
    case 'pull':
    case 'fetch':
      return sub === 'fetch'
        ? { lines: [muted(`From https://${GITOPS_REPO}`)] }
        : { lines: [], actions: [{ type: 'git/pull' }] };
    case 'add':
      return {
        lines: [muted('(staging is implicit here: git commit includes every modified file)')],
      };
    case 'restore':
    case 'checkout': {
      const path = p.rest[0] ?? p.positionals[1];
      if (!path) return fail(`usage: git ${sub} -- <file>`);
      return {
        lines: [],
        actions: [{ type: 'git/discard', path }],
        after: () => [out(`Updated 1 path from the index`)],
      };
    }
    case 'remote':
      return {
        lines: [
          out(`origin\thttps://${GITOPS_REPO}.git (fetch)`),
          out(`origin\thttps://${GITOPS_REPO}.git (push)`),
        ],
      };
  }
  const s = suggest(sub, GIT_SUBCOMMANDS);
  return fail(
    `git: '${sub}' is not a git command. See 'git'.${s ? `\n\nThe most similar command is\n\t${s}` : ''}`,
  );
}
