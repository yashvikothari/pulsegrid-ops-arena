/**
 * Canonical form of a command, so drills accept equivalent spellings (R9.3):
 * flag order, `--k=v` vs `--k v`, short vs long flags, resource aliases, and the
 * implicit kube context all normalize to the same string.
 */
import type { EnvId } from '../sim/world/types';
import { RESOURCE_ALIASES } from './commands/kubectl';
import { parseArgs } from './parse';
import { tokenize } from './tokenize';

const FLAG_ALIASES: Record<string, Record<string, string>> = {
  kubectl: {
    n: 'namespace',
    o: 'output',
    l: 'selector',
    A: 'all-namespaces',
    p: 'patch',
    c: 'container',
  },
  git: { m: 'message', n: 'max-count' },
  curl: {
    I: 'head',
    v: 'verbose',
    s: 'silent',
    m: 'max-time',
    H: 'header',
    i: 'include',
    X: 'request',
  },
  psql: { c: 'command', d: 'dbname', U: 'username' },
  docker: { n: 'tail' },
};

/** kubectl verbs whose first argument is a resource type. */
const TYPED_VERBS = new Set(['get', 'describe', 'delete', 'top', 'scale', 'patch']);

function canonicalResource(token: string): string {
  if (token.includes('/')) {
    const [t, n] = token.split('/', 2) as [string, string];
    return `${RESOURCE_ALIASES[t] ?? t}/${n}`;
  }
  return RESOURCE_ALIASES[token] ?? token;
}

export interface NormalizeOptions {
  /** Context to assume when a kubectl command has no --context flag. */
  defaultContext?: EnvId;
}

export function normalizeCommand(line: string, opts: NormalizeOptions = {}): string {
  const tk = tokenize(line.trim());
  const [root, ...rest] = tk.tokens;
  if (!root) return '';
  const args = parseArgs(rest);
  const aliases = FLAG_ALIASES[root] ?? {};
  const flags = new Map<string, string | true>();
  for (const [k, v] of Object.entries(args.flags)) flags.set(aliases[k] ?? k, v);

  let positionals = [...args.positionals];
  if (root === 'kubectl') {
    const verb = positionals[0];
    if (verb && TYPED_VERBS.has(verb) && positionals[1])
      positionals[1] = canonicalResource(positionals[1]);
    // `get pods x` and `get pods/x` are the same.
    if (
      verb &&
      TYPED_VERBS.has(verb) &&
      positionals[1] &&
      !positionals[1].includes('/') &&
      positionals[2]
    ) {
      positionals = [verb, `${positionals[1]}/${positionals[2]}`, ...positionals.slice(3)];
    }
    if (!flags.has('context') && opts.defaultContext) flags.set('context', opts.defaultContext);
    if (flags.get('namespace') === 'pulsegrid') flags.delete('namespace');
  }
  if (root === 'psql') {
    const cmd = flags.get('command');
    if (typeof cmd === 'string')
      flags.set('command', cmd.trim().replace(/;$/, '').replace(/\s+/g, ' ').toLowerCase());
  }
  if (root === 'curl') {
    positionals = positionals.map((u) => (u.includes('://') ? u : `https://${u}`));
  }
  const flagParts = [...flags.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => (v === true ? `--${k}` : `--${k}=${v}`));
  return [
    root,
    ...positionals,
    ...flagParts,
    ...(args.rest.length ? ['--', ...args.rest] : []),
  ].join(' ');
}
