/** Tab completion from a grammar tree plus live World names (R12.3, task 10.2). */
import { HOSTS, S3_BUCKETS } from '../data/network';
import { ancestry } from '../sim/world/git';
import type { EnvId, World } from '../sim/world/types';
import { DATABASES } from './commands/access';
import { RESOURCE_ALIASES } from './commands/kubectl';
import { VALUE_FLAGS } from './parse';
import { rootNames } from './registry';
import { tokenize } from './tokenize';

type ArgKind =
  | 'resource'
  | 'resourceName'
  | 'pod'
  | 'workloadRef'
  | 'rollout'
  | 'app'
  | 'sha'
  | 's3url'
  | 'container'
  | 'context'
  | 'db'
  | 'host'
  | 'url'
  | 'command'
  | 'logTarget'
  | 'sshHost'
  | 'remote'
  | `static:${string}`;

interface CNode {
  subs?: Record<string, CNode>;
  args?: ArgKind[];
  flags?: string[];
}

const leaf = (args?: ArgKind[], flags?: string[]): CNode => ({
  ...(args ? { args } : {}),
  ...(flags ? { flags } : {}),
});

const ROLLOUT_LEAF = leaf(['rollout']);

export const GRAMMAR: Record<string, CNode> = {
  kubectl: {
    flags: ['--context=', '--namespace', '-n', '-o', '-l', '-A'],
    subs: {
      get: leaf(['resource', 'resourceName'], ['-o', '-l', '-A']),
      describe: leaf(['resource', 'resourceName']),
      logs: leaf(['logTarget'], ['--tail=']),
      top: leaf(['static:pod|node'], ['-l']),
      scale: leaf(['workloadRef'], ['--replicas=']),
      set: { subs: { image: leaf(['workloadRef']) } },
      rollout: {
        subs: {
          status: leaf(['workloadRef']),
          undo: leaf(['workloadRef']),
          history: leaf(['workloadRef']),
          restart: leaf(['workloadRef']),
        },
      },
      patch: leaf(['workloadRef'], ['--type', '-p']),
      delete: leaf(['static:pod|netpol|pvc|pv', 'resourceName']),
      create: { subs: { job: leaf(undefined, ['--from=cronjob/']) } },
      exec: leaf(['pod']),
      config: {
        subs: { 'get-contexts': {}, 'current-context': {}, 'use-context': leaf(['context']) },
      },
      argo: {
        subs: {
          rollouts: {
            subs: {
              get: { subs: { rollout: ROLLOUT_LEAF } },
              list: { subs: { rollouts: {} } },
              promote: ROLLOUT_LEAF,
              abort: ROLLOUT_LEAF,
              retry: ROLLOUT_LEAF,
              status: ROLLOUT_LEAF,
              undo: ROLLOUT_LEAF,
              set: { subs: { image: ROLLOUT_LEAF } },
            },
          },
        },
      },
    },
  },
  argocd: {
    subs: {
      app: {
        subs: {
          list: {},
          get: leaf(['app']),
          diff: leaf(['app']),
          sync: leaf(['app']),
          history: leaf(['app']),
          set: leaf(['app'], ['--self-heal', '--sync-policy']),
          rollback: leaf(['app']),
        },
      },
      login: {},
      version: {},
    },
  },
  git: {
    subs: {
      status: {},
      log: leaf(undefined, ['--oneline', '-n']),
      show: leaf(['sha']),
      diff: {},
      revert: leaf(['sha']),
      commit: leaf(undefined, ['-m']),
      push: {},
      pull: {},
      add: {},
      restore: {},
      remote: {},
    },
  },
  curl: leaf(['url'], ['-I', '-v', '-s', '-i', '-m', '-H']),
  dig: leaf(['host'], []),
  tsh: {
    subs: {
      login: leaf(undefined, [`--proxy=${HOSTS.teleport}`, '--user=']),
      logout: {},
      status: {},
      ls: {},
      db: { subs: { ls: {}, login: leaf(['db']), connect: leaf(['db']) } },
      proxy: { subs: { db: leaf(['db'], ['--tunnel', '--port']) } },
      ssh: leaf(['sshHost', 'remote']),
    },
  },
  psql: leaf(undefined, ['-c']),
  aws: {
    subs: {
      s3: {
        subs: {
          ls: leaf(['s3url'], ['--recursive', '--summarize']),
          rm: leaf(['s3url'], ['--recursive']),
          cp: leaf(['s3url']),
        },
      },
      s3api: {
        subs: {
          'get-bucket-versioning': leaf(undefined, ['--bucket']),
          'put-bucket-versioning': leaf(undefined, ['--bucket', '--versioning-configuration']),
          'list-object-versions': leaf(undefined, ['--bucket', '--prefix']),
          'delete-object': leaf(undefined, ['--bucket', '--key', '--version-id']),
          'get-bucket-lifecycle-configuration': leaf(undefined, ['--bucket']),
          'put-bucket-lifecycle-configuration': leaf(undefined, [
            '--bucket',
            '--lifecycle-configuration',
          ]),
        },
      },
      ec2: {
        subs: {
          'describe-volumes': leaf(undefined, ['--filters']),
          'delete-volume': leaf(undefined, ['--volume-id']),
        },
      },
    },
  },
  docker: {
    subs: {
      ps: {},
      logs: leaf(['container'], ['--tail']),
      inspect: leaf(['container']),
      stats: leaf(undefined, ['--no-stream']),
    },
  },
  help: leaf(['command']),
  clear: {},
  history: {},
};

const RESOURCE_CHOICES = [
  'pods',
  'deploy',
  'rollouts',
  'svc',
  'nodes',
  'netpol',
  'pvc',
  'pv',
  'pdb',
  'events',
  'rs',
  'cronjobs',
  'jobs',
  'secrets',
];

const EXAMPLE_URLS = [
  'https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
  'https://pulsegrid.sim/imgproxy/w_640/hero.jpg?sig=FAKEsig01',
  'https://api.pulsegrid.sim/api/v1/feed',
  'https://stage.pulsegrid.sim/',
];

function envFrom(world: World, tokens: string[]): EnvId {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    const v = t.startsWith('--context=')
      ? t.slice(10)
      : t === '--context'
        ? tokens[i + 1]
        : undefined;
    if (v === 'dev' || v === 'stage' || v === 'prod') return v;
  }
  return world.session.kubeContext;
}

function dynamic(world: World, kind: ArgKind, env: EnvId, positionals: string[]): string[] {
  const c = world.clusters[env];
  const wls = Object.values(c.workloads);
  if (kind.startsWith('static:')) return kind.slice(7).split('|');
  switch (kind) {
    case 'resource':
      return RESOURCE_CHOICES;
    case 'resourceName': {
      const type = RESOURCE_ALIASES[positionals[positionals.length - 1] ?? ''];
      if (type === 'pods') return wls.flatMap((w) => w.pods.map((p) => p.name));
      if (type === 'deployments')
        return wls.filter((w) => w.kind === 'Deployment').map((w) => w.name);
      if (type === 'rollouts') return wls.filter((w) => w.kind === 'Rollout').map((w) => w.name);
      if (type === 'nodes') return c.nodes.map((n) => n.name);
      if (type === 'networkpolicies') return c.networkPolicies.map((n) => n.name);
      if (type === 'services') return wls.map((w) => w.name);
      if (type === 'persistentvolumeclaims') return c.pvcs.map((x) => x.name);
      if (type === 'persistentvolumes') return c.pvs.map((x) => x.name);
      if (type === 'cronjobs') return Object.keys(c.cronJobs);
      if (type === 'secrets') return Object.keys(c.secrets);
      if (type === 'jobs')
        return Object.values(c.cronJobs).flatMap((cj) => cj.runs.map((r) => `${cj.name}-${r.id}`));
      return [];
    }
    case 'pod':
      return [
        ...wls.flatMap((w) => w.pods.map((p) => p.name)),
        ...wls.filter((w) => w.kind === 'Deployment').map((w) => `deploy/${w.name}`),
      ];
    case 'logTarget':
      return [
        ...wls.flatMap((w) => w.pods.map((p) => p.name)),
        ...Object.keys(c.cronJobs).map((n) => `cronjob/${n}`),
      ];
    case 'sshHost':
      return ['obs-vm-01', 'bastion-01'];
    case 'remote':
      return ['--'];
    case 'workloadRef':
      return wls.map((w) => `${w.kind === 'Rollout' ? 'rollout' : 'deploy'}/${w.name}`);
    case 'rollout':
      return wls.filter((w) => w.kind === 'Rollout').map((w) => w.name);
    case 'app':
      return Object.keys(world.argo.apps);
    case 'sha':
      return ancestry(world.git, world.git.localHead)
        .reverse()
        .map((x) => x.sha);
    case 's3url':
      return S3_BUCKETS.flatMap((b) => [
        `s3://${b}/`,
        ...Object.keys(world.data.s3[b].objects).map((k) => `s3://${b}/${k}`),
      ]);
    case 'container':
      return world.obs.containers.map((x) => x.name);
    case 'context':
      return ['dev', 'stage', 'prod'];
    case 'db':
      return [...DATABASES];
    case 'host':
      return ['+short', ...Object.values(HOSTS)];
    case 'url':
      return EXAMPLE_URLS;
    case 'command':
      return Object.keys(GRAMMAR).filter((k) => !['help', 'clear', 'history'].includes(k));
  }
  return [];
}

function flagValueChoices(world: World, flag: string): string[] | undefined {
  switch (flag) {
    case '--context':
      return ['dev', 'stage', 'prod'];
    case '--bucket':
      return [...S3_BUCKETS];
    case '-n':
    case '--namespace':
      return ['pulsegrid', 'traefik', 'kube-system'];
    case '--sync-policy':
      return ['automated', 'none'];
    case '-o':
      return ['wide', 'yaml'];
    case '-l':
      return Object.values(world.clusters[world.session.kubeContext].workloads).map(
        (w) => `app=${w.name}`,
      );
  }
  return undefined;
}

function candidates(world: World, tokens: string[], partial: string): string[] {
  if (tokens.length === 0) return rootNames();
  const root = tokens[0] ?? '';
  let node = GRAMMAR[root];
  if (!node) return [];
  const env = envFrom(world, tokens);
  const rootFlags = node.flags ?? [];
  const positionals: string[] = [];
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i] ?? '';
    if (t.startsWith('-')) {
      const name = t.replace(/^-+/, '');
      if (!t.includes('=') && VALUE_FLAGS.has(name)) i++;
      continue;
    }
    const sub: CNode | undefined = positionals.length === 0 ? node.subs?.[t] : undefined;
    if (sub) node = sub;
    else positionals.push(t);
  }
  const prev = tokens[tokens.length - 1] ?? '';
  if (!partial.startsWith('-') && prev.startsWith('-') && !prev.includes('=')) {
    const vals = flagValueChoices(world, prev);
    if (vals) return vals;
  }
  if (partial.startsWith('--context='))
    return ['dev', 'stage', 'prod'].map((c) => `--context=${c}`);
  if (partial.startsWith('-')) return [...new Set([...(node.flags ?? []), ...rootFlags])];
  if (node.subs && positionals.length === 0) return Object.keys(node.subs);
  const kind = node.args?.[positionals.length];
  return kind ? dynamic(world, kind, env, positionals) : [];
}

function commonPrefix(items: string[]): string {
  if (items.length === 0) return '';
  let p = items[0] ?? '';
  for (const s of items) while (!s.startsWith(p)) p = p.slice(0, -1);
  return p;
}

export interface Completion {
  line: string;
  /** Shown when several candidates match. */
  options: string[];
}

export function complete(world: World, line: string): Completion {
  const endsWithSpace = line === '' || /\s$/.test(line);
  const tokens = [...tokenize(line).tokens];
  const partial = endsWithSpace ? '' : (tokens.pop() ?? '');
  const matches = [...new Set(candidates(world, tokens, partial))].filter((c) =>
    c.startsWith(partial),
  );
  if (matches.length === 0) return { line, options: [] };
  const base = line.slice(0, line.length - partial.length);
  if (matches.length === 1) {
    const m = matches[0] ?? '';
    const tail = m.endsWith('=') || m.endsWith('/') ? '' : ' ';
    return { line: base + m + tail, options: [] };
  }
  const prefix = commonPrefix(matches);
  return {
    line: base + (prefix.length > partial.length ? prefix : partial),
    options: matches.slice(0, 60),
  };
}
