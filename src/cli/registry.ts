/** Command families (task 10.2). Each family is a pure handler over the World. */
import { accessCommands } from './commands/accessFamilies';
import { argocdCommand } from './commands/argocd';
import { awsCommand } from './commands/aws';
import { dockerCommand } from './commands/docker';
import { gitCommand } from './commands/git';
import { kubectlCommand } from './commands/kubectl';
import { curlCommand, digCommand } from './commands/net';
import type { World } from '../sim/world/types';
import { resolveExample } from './examples';
import { lines, muted, out, type CommandFamily } from './types';

export const FAMILIES: CommandFamily[] = [
  {
    name: 'kubectl',
    summary: 'Inspect and change the dev, stage, and prod clusters',
    usage: [
      'kubectl --context=<ctx> get pods',
      'kubectl --context=<ctx> describe pod <pod>',
      'kubectl --context=<ctx> logs <pod> --tail=20',
      'kubectl --context=prod get cronjobs',
      'kubectl --context=prod get pvc',
      'kubectl argo rollouts get rollout pulse-api --context=prod',
    ],
    run: kubectlCommand,
  },
  {
    name: 'argocd',
    summary: 'GitOps apps: sync status, diff, history, sync policy',
    usage: ['argocd app list', 'argocd app get <app>', 'argocd app diff <app>'],
    run: argocdCommand,
  },
  {
    name: 'git',
    summary: 'The pulsegrid/gitops repo (desired state)',
    usage: ['git log --oneline', 'git show <sha>', 'git status', 'git push'],
    run: gitCommand,
  },
  {
    name: 'curl',
    summary: 'HTTP requests through DNS, CDN, WAF, and origin',
    usage: [
      'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
      'curl -v https://api.pulsegrid.sim/api/v1/feed',
    ],
    run: curlCommand,
  },
  {
    name: 'dig',
    summary: 'DNS lookups (Proxied vs DNS-only)',
    usage: ['dig +short pulsegrid.sim', 'dig stage.pulsegrid.sim'],
    run: digCommand,
  },
  ...accessCommands,
  {
    name: 'aws',
    summary: 'S3 buckets, versions, and delete markers',
    usage: [
      'aws s3 ls s3://pulsegrid-media-prod/',
      'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/',
    ],
    run: awsCommand,
  },
  {
    name: 'docker',
    summary: 'Containers on the Obs-VM (OTel, Prometheus, Loki, Tempo, Grafana)',
    usage: ['docker ps', 'docker logs loki --tail 20', 'docker inspect prometheus'],
    run: dockerCommand,
  },
];

export const BUILTINS = ['help', 'clear', 'history'] as const;

/** Real tools that are not simulated, with the closest supported alternative. */
export const NOT_SIMULATED: Record<string, string> = {
  helm: 'Helm charts are rendered by ArgoCD from values.yaml. Change values in the Config tab, or inspect with argocd app diff.',
  terraform: 'Infrastructure changes are out of scope here. Use the Config tab for edge settings.',
  ssh: 'Use tsh (Teleport) for access. Interactive shells are not simulated.',
  nslookup: 'Use dig instead, for example: dig +short pulsegrid.sim',
  host: 'Use dig instead, for example: dig +short pulsegrid.sim',
  ping: 'ICMP is not simulated. Use curl -v to test reachability.',
  traceroute: 'Not simulated. Use curl -v and dig to follow the request path.',
  vim: 'There is no editor here. Edit values.yaml in the Config tab.',
  nano: 'There is no editor here. Edit values.yaml in the Config tab.',
  k9s: 'Not simulated. Use kubectl get pods -A.',
  stern: 'Not simulated. Use kubectl logs with a pod name from kubectl get pods.',
};

export function findFamily(name: string): CommandFamily | undefined {
  return FAMILIES.find((f) => f.name === name);
}

export function rootNames(): string[] {
  return [...FAMILIES.map((f) => f.name), ...BUILTINS];
}

export function helpLines(topic?: string, world?: World) {
  if (topic) {
    const f = findFamily(topic);
    if (!f) return lines(`help: no help for "${topic}"`, 'err');
    return [
      out(`${f.name}: ${f.summary}`),
      out('Examples:'),
      ...f.usage.map((u) => muted(`  ${world ? resolveExample(world, u) : u}`)),
    ];
  }
  return [
    out('PulseGrid ops terminal. Everything here is simulated in your browser.'),
    out(''),
    ...FAMILIES.map((f) => out(`  ${f.name.padEnd(8)} ${f.summary}`)),
    out(`  ${'help'.padEnd(8)} help <command> for examples`),
    out(`  ${'clear'.padEnd(8)} clear the screen (Ctrl+L)`),
    out(`  ${'history'.padEnd(8)} show previous commands`),
    out(''),
    muted('Tab completes commands and names. Up and Down browse history.'),
  ];
}
