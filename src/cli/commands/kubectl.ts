/** `kubectl` (Appendix F, task 10.3) plus the `kubectl argo rollouts` plugin entry point. */
import { HOSTS } from '../../data/network';
import { canReach, nodeRequests, servingPods } from '../../sim/controllers/kube';
import { formatCpu, formatMemory, parseCpu, parseMemory } from '../../sim/world/quantity';
import { WORKLOAD_NAMES } from '../../sim/world/schema';
import type { EnvId, Resources, Workload, World } from '../../sim/world/types';
import { age, table } from '../format';
import { flagStr, hasFlag, parseArgs, type ParsedArgs } from '../parse';
import { suggest } from '../suggest';
import { err, fail, lines, muted, out, type CliContext, type CliResult, type Line } from '../types';
import {
  allPods,
  clusterIp,
  findPod,
  isWorkloadName,
  nsFlag,
  podReady,
  podStatus,
  resolveEnv,
  selectorApp,
} from './common';
import { podLogs } from './logs';
import {
  createJob,
  deleteExtra,
  describeExtra,
  EXTRA_ALIASES,
  getExtra,
  logsExtra,
  opensearchCurl,
  patchSecret,
} from './kubectlExtra';
import { rolloutsCommand } from './rollouts';

export const RESOURCE_ALIASES: Record<string, string> = {
  po: 'pods',
  pod: 'pods',
  pods: 'pods',
  deploy: 'deployments',
  deployment: 'deployments',
  deployments: 'deployments',
  ro: 'rollouts',
  rollout: 'rollouts',
  rollouts: 'rollouts',
  svc: 'services',
  service: 'services',
  services: 'services',
  no: 'nodes',
  node: 'nodes',
  nodes: 'nodes',
  netpol: 'networkpolicies',
  networkpolicy: 'networkpolicies',
  networkpolicies: 'networkpolicies',
  pvc: 'persistentvolumeclaims',
  persistentvolumeclaim: 'persistentvolumeclaims',
  persistentvolumeclaims: 'persistentvolumeclaims',
  pdb: 'poddisruptionbudgets',
  poddisruptionbudget: 'poddisruptionbudgets',
  poddisruptionbudgets: 'poddisruptionbudgets',
  ev: 'events',
  event: 'events',
  events: 'events',
  rs: 'replicasets',
  replicaset: 'replicasets',
  replicasets: 'replicasets',
  ns: 'namespaces',
  namespace: 'namespaces',
  namespaces: 'namespaces',
  ...EXTRA_ALIASES,
};

export const KUBECTL_SUBCOMMANDS = [
  'get',
  'describe',
  'logs',
  'top',
  'scale',
  'set',
  'rollout',
  'patch',
  'delete',
  'exec',
  'config',
  'argo',
  'apply',
  'edit',
  'create',
  'cluster-info',
  'version',
] as const;

const KIND_LABEL: Record<Workload['kind'], string> = {
  Deployment: 'deployment.apps',
  Rollout: 'rollout.argoproj.io',
  StatefulSet: 'statefulset.apps',
};

/** Splits `deploy/x` or `deploy x` into a canonical resource type and name. */
export function resourceRef(positionals: string[]): {
  type?: string;
  name?: string;
  rawType?: string;
} {
  const [a, b] = positionals;
  if (!a) return {};
  if (a.includes('/')) {
    const [t, n] = a.split('/', 2) as [string, string];
    return { type: RESOURCE_ALIASES[t], name: n, rawType: t };
  }
  return { type: RESOURCE_ALIASES[a], name: b, rawType: a };
}

type WlLookup = { ok: true; wl: Workload } | { ok: false; lines: Line[] };

/** Finds a Deployment or Rollout by name, with kubectl-accurate NotFound errors and hints. */
function lookupWorkload(
  world: World,
  env: EnvId,
  args: ParsedArgs,
  type: string,
  name: string | undefined,
): WlLookup {
  if (!name) return { ok: false, lines: [err(`error: resource name may not be empty`)] };
  const { ns } = nsFlag(args);
  const group = type === 'rollouts' ? 'rollouts.argoproj.io' : 'deployments.apps';
  const notFound = (hint?: string): WlLookup => ({
    ok: false,
    lines: [
      err(`Error from server (NotFound): ${group} "${name}" not found`),
      ...(hint ? [muted(hint)] : []),
    ],
  });
  if (!isWorkloadName(name)) {
    const s = suggest(name, WORKLOAD_NAMES);
    return notFound(s ? `hint: did you mean "${s}"?` : undefined);
  }
  const wl = world.clusters[env].workloads[name];
  if (wl.namespace !== ns)
    return notFound(`hint: ${name} lives in namespace "${wl.namespace}". Add -n ${wl.namespace}.`);
  const wantKind = type === 'rollouts' ? 'Rollout' : 'Deployment';
  if (wl.kind !== wantKind) {
    return notFound(
      wl.kind === 'Rollout'
        ? `hint: ${name} in ${env} is an Argo Rollout, not a Deployment. Try: kubectl argo rollouts get rollout ${name} --context=${env}`
        : `hint: ${name} in ${env} is a Deployment. Use deploy/${name}.`,
    );
  }
  return { ok: true, wl };
}

function wlByAppName(world: World, env: EnvId, name: string): Workload | undefined {
  return isWorkloadName(name) ? world.clusters[env].workloads[name] : undefined;
}

// ---------------------------------------------------------------- get

function getPods(world: World, env: EnvId, args: ParsedArgs, name?: string): CliResult {
  const { all, ns } = nsFlag(args);
  const sel = selectorApp(args);
  if (!sel.ok) return fail(sel.error);
  const wide = flagStr(args, 'output', 'o') === 'wide';
  let rows = allPods(world, env).filter(({ wl }) => all || wl.namespace === ns);
  if (sel.app) rows = rows.filter(({ wl }) => wl.name === sel.app);
  if (name) {
    rows = rows.filter(({ pod }) => pod.name === name);
    if (rows.length === 0) return fail(`Error from server (NotFound): pods "${name}" not found`);
  }
  if (rows.length === 0) return { lines: [out(`No resources found in ${ns} namespace.`)] };
  const headers = [
    ...(all ? ['NAMESPACE'] : []),
    'NAME',
    'READY',
    'STATUS',
    'RESTARTS',
    'AGE',
    ...(wide ? ['IP', 'NODE'] : []),
  ];
  const body = rows.map(({ wl, pod }) => [
    ...(all ? [wl.namespace] : []),
    pod.name,
    podReady(pod),
    podStatus(pod),
    pod.restarts > 0 && pod.lastTermination
      ? `${pod.restarts} (${age(world.tick - pod.lastTermination.tick)} ago)`
      : String(pod.restarts),
    age(world.tick - pod.createdTick),
    ...(wide ? [pod.ip ?? '<none>', pod.node ?? '<none>'] : []),
  ]);
  return { lines: table(headers, body).map(out) };
}

function workloadRows(
  world: World,
  env: EnvId,
  args: ParsedArgs,
  kind: Workload['kind'],
  name?: string,
): Workload[] | CliResult {
  const { all, ns } = nsFlag(args);
  let wls = Object.values(world.clusters[env].workloads).filter(
    (w) => w.kind === kind && (all || w.namespace === ns),
  );
  if (name) {
    wls = wls.filter((w) => w.name === name);
    if (wls.length === 0) {
      const look = lookupWorkload(
        world,
        env,
        args,
        kind === 'Rollout' ? 'rollouts' : 'deployments',
        name,
      );
      return { lines: look.ok ? [] : look.lines };
    }
  }
  return wls;
}

function get(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const { world } = ctx;
  const ref = resourceRef(p.positionals.slice(1));
  if (!ref.rawType)
    return fail(
      'error: You must specify the type of resource to get. Use "kubectl get pods", "deploy", "svc", "nodes", "netpol", "pvc", "pdb", "events", "rollouts".',
    );
  if (!ref.type) {
    const s = suggest(ref.rawType, Object.keys(RESOURCE_ALIASES));
    return fail(
      `error: the server doesn't have a resource type "${ref.rawType}"${s ? `\nDid you mean "${s}"?` : ''}`,
    );
  }
  const c = world.clusters[env];
  const { all, ns } = nsFlag(p);
  switch (ref.type) {
    case 'pods':
      return getPods(world, env, p, ref.name);
    case 'deployments': {
      const r = workloadRows(world, env, p, 'Deployment', ref.name);
      if (!Array.isArray(r)) return r;
      if (r.length === 0) return { lines: [out(`No resources found in ${ns} namespace.`)] };
      return {
        lines: table(
          [...(all ? ['NAMESPACE'] : []), 'NAME', 'READY', 'UP-TO-DATE', 'AVAILABLE', 'AGE'],
          r.map((w) => {
            const ready = servingPods(w).length;
            const upToDate = w.pods.filter((pd) => pd.rsHash === w.currentRs).length;
            return [
              ...(all ? [w.namespace] : []),
              w.name,
              `${ready}/${w.replicas}`,
              Math.min(upToDate, w.replicas),
              ready,
              age(world.tick - w.createdTick),
            ];
          }),
        ).map(out),
      };
    }
    case 'rollouts': {
      const r = workloadRows(world, env, p, 'Rollout', ref.name);
      if (!Array.isArray(r)) return r;
      if (r.length === 0) return { lines: [out(`No resources found in ${ns} namespace.`)] };
      return {
        lines: table(
          ['NAME', 'DESIRED', 'CURRENT', 'UP-TO-DATE', 'AVAILABLE', 'AGE'],
          r.map((w) => [
            w.name,
            w.replicas,
            w.pods.length,
            w.pods.filter((pd) => pd.rsHash === w.currentRs).length,
            servingPods(w).length,
            age(world.tick - w.createdTick),
          ]),
        ).map(out),
      };
    }
    case 'replicasets': {
      const rows = Object.values(c.workloads)
        .filter((w) => all || w.namespace === ns)
        .flatMap((w) =>
          w.replicaSets.map((rs) => {
            const pods = w.pods.filter((pd) => pd.rsHash === rs.hash);
            const desired =
              w.kind === 'Rollout'
                ? rs.hash === w.rollout?.activeRs || rs.hash === w.rollout?.previewRs
                  ? w.replicas
                  : 0
                : rs.hash === w.currentRs
                  ? w.replicas
                  : 0;
            return [
              `${w.name}-${rs.hash}`,
              desired,
              pods.length,
              pods.filter((pd) => pd.ready).length,
              age(world.tick - rs.createdTick),
            ];
          }),
        );
      return { lines: table(['NAME', 'DESIRED', 'CURRENT', 'READY', 'AGE'], rows).map(out) };
    }
    case 'services': {
      const rows = WORKLOAD_NAMES.filter((n) => all || c.workloads[n].namespace === ns).map((n) => {
        const w = c.workloads[n];
        const type = n === 'traefik' ? 'LoadBalancer' : 'ClusterIP';
        return [
          w.name,
          type,
          clusterIp(env, n),
          n === 'traefik' ? 'pending-l4-lb' : '<none>',
          n === 'traefik' ? '80:30080/TCP,443:30443/TCP' : `${w.port}/TCP`,
          age(world.tick - w.createdTick),
        ];
      });
      return {
        lines: table(['NAME', 'TYPE', 'CLUSTER-IP', 'EXTERNAL-IP', 'PORT(S)', 'AGE'], rows).map(
          out,
        ),
      };
    }
    case 'nodes':
      return {
        lines: table(
          ['NAME', 'STATUS', 'ROLES', 'AGE', 'VERSION'],
          c.nodes.map((n) => [
            n.name,
            'Ready',
            c.flavor === 'k3s' ? 'control-plane,master' : '<none>',
            age(world.tick - n.createdTick),
            c.version,
          ]),
        ).map(out),
      };
    case 'networkpolicies': {
      const pols = c.networkPolicies.filter((np) => all || np.namespace === ns);
      if (pols.length === 0) return { lines: [out(`No resources found in ${ns} namespace.`)] };
      return {
        lines: [
          ...table(
            ['NAME', 'POD-SELECTOR', 'AGE'],
            pols.map((np) => [
              np.name,
              `app=${np.podSelector.app}`,
              age(world.tick - np.createdTick),
            ]),
          ).map(out),
          ...(c.cni === 'flannel'
            ? [muted(`note: ${c.name} uses Flannel, which does not enforce NetworkPolicy.`)]
            : []),
        ],
      };
    }
    case 'persistentvolumeclaims':
      return {
        lines: table(
          ['NAME', 'STATUS', 'VOLUME', 'CAPACITY', 'ACCESS MODES', 'STORAGECLASS', 'AGE'],
          c.pvcs
            .filter((v) => all || v.namespace === ns)
            .map((v) => [
              v.name,
              'Bound',
              v.volume,
              `${v.capacityGi}Gi`,
              'RWO',
              v.storageClass,
              age(world.tick - v.createdTick),
            ]),
        ).map(out),
      };
    case 'poddisruptionbudgets': {
      if (c.pdbs.length === 0) return { lines: [out(`No resources found in ${ns} namespace.`)] };
      return {
        lines: table(
          ['NAME', 'MIN AVAILABLE', 'MAX UNAVAILABLE', 'ALLOWED DISRUPTIONS', 'AGE'],
          c.pdbs.map((b) => {
            const ready = servingPods(c.workloads[b.app]).length;
            return [
              b.name,
              b.minAvailable,
              'N/A',
              Math.max(0, ready - b.minAvailable),
              age(world.tick - b.createdTick),
            ];
          }),
        ).map(out),
      };
    }
    case 'events': {
      const evs = world.events
        .filter((e) => (e.env === env || (!e.env && e.source !== 'git')) && e.object)
        .slice(-20);
      if (evs.length === 0) return { lines: [out(`No events found in ${ns} namespace.`)] };
      return {
        lines: table(
          ['LAST SEEN', 'TYPE', 'REASON', 'OBJECT', 'MESSAGE'],
          evs.map((e) => [
            age(world.tick - e.tick),
            e.level === 'info' ? 'Normal' : 'Warning',
            e.reason,
            e.object ?? '',
            e.message,
          ]),
        ).map(out),
      };
    }
    case 'namespaces':
      return {
        lines: table(
          ['NAME', 'STATUS', 'AGE'],
          ['default', 'kube-system', 'pulsegrid', 'traefik'].map((n) => [
            n,
            'Active',
            age(130_000),
          ]),
        ).map(out),
      };
  }
  const extra = getExtra(world, env, ref.type, ref.name);
  if (extra) return extra;
  return fail(`error: "${ref.rawType}" is not simulated`);
}

// ---------------------------------------------------------------- describe

function describePod(world: World, env: EnvId, name: string): CliResult {
  const hit = findPod(world, env, name);
  if (!hit) return fail(`Error from server (NotFound): pods "${name}" not found`);
  const { wl, pod } = hit;
  const rs = wl.replicaSets.find((r) => r.hash === pod.rsHash);
  const r = rs?.resources ?? wl.resources;
  const term = pod.lastTermination;
  const state = !pod.node
    ? 'Waiting'
    : pod.phase === 'ContainerCreating'
      ? 'Waiting'
      : pod.phase === 'CrashLoopBackOff' && !pod.ready
        ? 'Waiting'
        : 'Running';
  const reason = !pod.node
    ? 'Pending'
    : pod.phase === 'ContainerCreating'
      ? 'ContainerCreating'
      : pod.phase === 'CrashLoopBackOff' && !pod.ready
        ? 'CrashLoopBackOff'
        : '';
  const evs = world.events.filter((e) => e.object === `pod/${pod.name}`).slice(-6);
  const L = [
    `Name:             ${pod.name}`,
    `Namespace:        ${wl.namespace}`,
    `Node:             ${pod.node ? `${pod.node}/${world.clusters[env].nodes.find((n) => n.name === pod.node)?.ip ?? ''}` : '<none>'}`,
    `Labels:           app=${wl.name}`,
    `                  pod-template-hash=${pod.rsHash}`,
    `Status:           ${pod.node ? (pod.phase === 'ContainerCreating' ? 'Pending' : 'Running') : 'Pending'}`,
    `IP:               ${pod.ip ?? '<none>'}`,
    `Controlled By:    ReplicaSet/${wl.name}-${pod.rsHash}`,
    'Containers:',
    `  ${wl.name}:`,
    `    Image:          ${wl.image}:${pod.tag}`,
    `    Port:           ${wl.port}/TCP`,
    `    State:          ${state}`,
    ...(reason
      ? [`      Reason:       ${reason}`]
      : [`      Started:      ${age(world.tick - pod.startedTick)} ago`]),
    ...(term
      ? [
          `    Last State:     Terminated`,
          `      Reason:       ${term.reason}`,
          `      Exit Code:    ${term.exitCode}`,
          `      Finished:     ${age(world.tick - term.tick)} ago`,
        ]
      : []),
    `    Ready:          ${pod.ready ? 'True' : 'False'}`,
    `    Restart Count:  ${pod.restarts}`,
    '    Limits:',
    `      cpu:     ${formatCpu(r.cpuLimM)}`,
    `      memory:  ${formatMemory(r.memLimMi)}`,
    '    Requests:',
    `      cpu:     ${formatCpu(r.cpuReqM)}`,
    `      memory:  ${formatMemory(r.memReqMi)}`,
    `QoS Class:        ${r.cpuReqM === r.cpuLimM && r.memReqMi === r.memLimMi ? 'Guaranteed' : 'Burstable'}`,
    'Events:',
  ];
  if (evs.length === 0) L.push('  <none>');
  else
    L.push(
      ...table(
        ['  Type', 'Reason', 'Age', 'From', 'Message'],
        evs.map((e) => [
          `  ${e.level === 'info' ? 'Normal' : 'Warning'}`,
          e.reason,
          age(world.tick - e.tick),
          e.reason === 'Scheduled' || e.reason === 'FailedScheduling'
            ? 'default-scheduler'
            : 'kubelet',
          e.message,
        ]),
      ),
    );
  return { lines: L.map(out) };
}

function pct(used: number, total: number): string {
  return `(${Math.round((used / total) * 100)}%)`;
}

function describeNode(world: World, env: EnvId, name: string): CliResult {
  const c = world.clusters[env];
  const node = c.nodes.find((n) => n.name === name);
  if (!node) return fail(`Error from server (NotFound): nodes "${name}" not found`);
  const totals = nodeRequests(c).get(node.name) ?? { cpuM: 0, memMi: 0, cpuLimM: 0, memLimMi: 0 };
  const pods = allPods(world, env).filter(({ pod }) => pod.node === node.name);
  const used = pods.reduce((s, { pod }) => s + pod.memMi, 0);
  const pressure = used > node.memAllocMi * 0.95;
  const L = [
    `Name:               ${node.name}`,
    `Roles:              ${c.flavor === 'k3s' ? 'control-plane,master' : '<none>'}`,
    `Labels:             topology.kubernetes.io/zone=${node.zone}`,
    'Conditions:',
    '  Type             Status  Reason',
    `  MemoryPressure   ${pressure ? 'True ' : 'False'}   ${pressure ? 'KubeletHasInsufficientMemory' : 'KubeletHasSufficientMemory'}`,
    '  DiskPressure     False   KubeletHasNoDiskPressure',
    '  Ready            True    KubeletReady',
    'Addresses:',
    `  InternalIP:  ${node.ip}`,
    'Allocatable:',
    `  cpu:                ${formatCpu(node.cpuAllocM)}`,
    `  memory:             ${node.memAllocMi}Mi`,
    `Non-terminated Pods:          (${pods.length} in total)`,
    ...table(
      ['  Namespace', 'Name', 'CPU Requests', 'CPU Limits', 'Memory Requests', 'Memory Limits'],
      pods.map(({ wl, pod }) => {
        const r = wl.replicaSets.find((x) => x.hash === pod.rsHash)?.resources ?? wl.resources;
        return [
          `  ${wl.namespace}`,
          pod.name,
          formatCpu(r.cpuReqM),
          formatCpu(r.cpuLimM),
          formatMemory(r.memReqMi),
          formatMemory(r.memLimMi),
        ];
      }),
    ),
    'Allocated resources:',
    '  (Total limits may be over 100 percent, i.e., overcommitted.)',
    '  Resource           Requests          Limits',
    `  cpu                ${`${totals.cpuM}m ${pct(totals.cpuM, node.cpuAllocM)}`.padEnd(18)}${totals.cpuLimM}m ${pct(totals.cpuLimM, node.cpuAllocM)}`,
    `  memory             ${`${totals.memMi}Mi ${pct(totals.memMi, node.memAllocMi)}`.padEnd(18)}${totals.memLimMi}Mi ${pct(totals.memLimMi, node.memAllocMi)}`,
    `Memory in use (sim): ${Math.round(used)}Mi of ${node.memAllocMi}Mi allocatable ${pct(used, node.memAllocMi)}`,
    'Events:',
  ];
  const evs = world.events
    .filter((e) => e.env === env && e.reason === 'OOMKilled' && e.message.includes(node.name))
    .slice(-4);
  if (evs.length === 0) L.push('  <none>');
  else
    for (const e of evs)
      L.push(`  Warning  SystemOOM  ${age(world.tick - e.tick)}  kubelet  ${e.message}`);
  return { lines: L.map(out) };
}

function describeWorkload(world: World, env: EnvId, wl: Workload): string[] {
  const ready = servingPods(wl).length;
  return [
    `Name:                   ${wl.name}`,
    `Namespace:              ${wl.namespace}`,
    `Kind:                   ${wl.kind}`,
    `Selector:               app=${wl.name}`,
    `Replicas:               ${wl.replicas} desired | ${wl.pods.filter((p) => p.rsHash === wl.currentRs).length} updated | ${wl.pods.length} total | ${ready} available`,
    `StrategyType:           ${wl.kind === 'Rollout' ? 'BlueGreen' : 'RollingUpdate'}`,
    'Pod Template:',
    `  Image:      ${wl.image}:${wl.tag}`,
    `  Limits:     cpu ${formatCpu(wl.resources.cpuLimM)}, memory ${formatMemory(wl.resources.memLimMi)}`,
    `  Requests:   cpu ${formatCpu(wl.resources.cpuReqM)}, memory ${formatMemory(wl.resources.memReqMi)}`,
    `Managed by:             ArgoCD application ${wl.name}-${env} (auto-sync ${world.argo.apps[`${wl.name}-${env}`]?.autoSync ? 'on' : 'off'}, selfHeal ${world.argo.apps[`${wl.name}-${env}`]?.selfHeal ? 'on' : 'off'})`,
  ];
}

function describe(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const { world } = ctx;
  const ref = resourceRef(p.positionals.slice(1));
  if (!ref.type || !ref.name)
    return fail('error: usage: kubectl describe (pod|node|deploy|rollout|netpol) <name>');
  if (ref.type === 'pods') return describePod(world, env, ref.name);
  const extra = describeExtra(world, env, ref.type, ref.name);
  if (extra) return extra;
  if (ref.type === 'nodes') return describeNode(world, env, ref.name);
  if (ref.type === 'deployments' || ref.type === 'rollouts') {
    const look = lookupWorkload(world, env, p, ref.type, ref.name);
    if (!look.ok) return { lines: look.lines };
    return { lines: describeWorkload(world, env, look.wl).map(out) };
  }
  if (ref.type === 'networkpolicies') {
    const c = world.clusters[env];
    const np = c.networkPolicies.find((x) => x.name === ref.name);
    if (!np)
      return fail(
        `Error from server (NotFound): networkpolicies.networking.k8s.io "${ref.name}" not found`,
      );
    const L = [
      `Name:         ${np.name}`,
      `Namespace:    ${np.namespace}`,
      'Spec:',
      `  PodSelector:     app=${np.podSelector.app}`,
      '  Allowing ingress traffic:',
    ];
    if (np.ingress.length === 0)
      L.push('    <none> (Selected pods are isolated for ingress connectivity)');
    for (const rule of np.ingress) {
      L.push(
        `    To Port: ${rule.ports.length ? rule.ports.map((x) => `${x}/TCP`).join(', ') : '<any>'}`,
      );
      L.push('    From:');
      for (const f of rule.from)
        L.push(
          `      PodSelector: ${f.app ? `app=${f.app}` : '<any>'}${f.namespace ? `  NamespaceSelector: name=${f.namespace}` : ''}`,
        );
    }
    L.push(`  Policy Types: ${np.policyTypes.join(', ')}`);
    if (c.cni === 'flannel')
      L.push(
        '',
        `Note: ${c.name} runs Flannel. The API stores this policy, but nothing enforces it.`,
      );
    return { lines: L.map(out) };
  }
  return fail(`error: describe for "${ref.rawType}" is not simulated`);
}

// ---------------------------------------------------------------- logs, top

function logs(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const target = p.positionals[1];
  if (!target) return fail('error: expected a pod name. Usage: kubectl logs <pod> [--tail=N]');
  const jobLogs = logsExtra(ctx.world, env, target);
  if (jobLogs) return jobLogs;
  const tail = Math.min(50, Math.max(1, Number(flagStr(p, 'tail') ?? 12) || 12));
  let hit = findPod(ctx.world, env, target);
  if (!hit && target.includes('/')) {
    const ref = resourceRef([target]);
    const wl = ref.name ? wlByAppName(ctx.world, env, ref.name) : undefined;
    const pod = wl ? (servingPods(wl)[0] ?? wl.pods[0]) : undefined;
    if (wl && pod) hit = { wl, pod };
  }
  if (!hit) return fail(`Error from server (NotFound): pods "${target}" not found`);
  if (!hit.pod.node)
    return fail(
      `Error from server (BadRequest): container "${hit.wl.name}" in pod "${hit.pod.name}" is waiting to start: Pending`,
    );
  return { lines: podLogs(ctx.world, env, hit.wl, hit.pod, tail).map(out) };
}

function top(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const what = RESOURCE_ALIASES[p.positionals[1] ?? ''];
  const c = ctx.world.clusters[env];
  if (what === 'nodes') {
    return {
      lines: table(
        ['NAME', 'CPU(cores)', 'CPU%', 'MEMORY(bytes)', 'MEMORY%'],
        c.nodes.map((n) => {
          const pods = allPods(ctx.world, env).filter(({ pod }) => pod.node === n.name);
          const cpu = pods.reduce((s, { pod }) => s + pod.cpuM, 0) + 150;
          const mem = pods.reduce((s, { pod }) => s + pod.memMi, 0) + 380;
          return [
            n.name,
            `${Math.round(cpu)}m`,
            `${Math.round((cpu / n.cpuAllocM) * 100)}%`,
            `${Math.round(mem)}Mi`,
            `${Math.round((mem / n.memAllocMi) * 100)}%`,
          ];
        }),
      ).map(out),
    };
  }
  if (what !== 'pods') return fail('error: usage: kubectl top (pod|node) [-l app=<name>]');
  const sel = selectorApp(p);
  if (!sel.ok) return fail(sel.error);
  const { all, ns } = nsFlag(p);
  const rows = allPods(ctx.world, env).filter(
    ({ wl, pod }) =>
      pod.node &&
      pod.phase !== 'ContainerCreating' &&
      (all || wl.namespace === ns) &&
      (!sel.app || wl.name === sel.app),
  );
  if (rows.length === 0) return { lines: [out('No resources found.')] };
  return {
    lines: table(
      ['NAME', 'CPU(cores)', 'MEMORY(bytes)'],
      rows.map(({ pod }) => [pod.name, `${Math.round(pod.cpuM)}m`, `${Math.round(pod.memMi)}Mi`]),
    ).map(out),
  };
}

// ---------------------------------------------------------------- mutations

function scale(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const ref = resourceRef(p.positionals.slice(1));
  const replicas = Number(flagStr(p, 'replicas'));
  if (!ref.type || !ref.name || flagStr(p, 'replicas') === undefined)
    return fail('error: usage: kubectl scale deploy/<name> --replicas=N');
  if (!Number.isInteger(replicas)) return fail('error: --replicas must be an integer');
  if (ref.type !== 'deployments' && ref.type !== 'rollouts')
    return fail(`error: cannot scale ${ref.rawType}`);
  const look = lookupWorkload(ctx.world, env, p, ref.type, ref.name);
  if (!look.ok) return { lines: look.lines };
  return { lines: [], actions: [{ type: 'kube/scale', env, name: look.wl.name, replicas }] };
}

function setImage(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  if (p.positionals[1] !== 'image') return fail('error: only "kubectl set image" is simulated');
  const ref = resourceRef(p.positionals.slice(2));
  const assign =
    ref.rawType && p.positionals[2]?.includes('/') ? p.positionals[3] : p.positionals[4];
  if (!ref.type || !ref.name || !assign?.includes('='))
    return fail('error: usage: kubectl set image deploy/<name> <container>=<image>:<tag>');
  const look = lookupWorkload(ctx.world, env, p, ref.type, ref.name);
  if (!look.ok) return { lines: look.lines };
  const tag = assign.split('=')[1]?.split(':').pop();
  if (!tag)
    return fail(
      'error: image must include a tag, for example pulse-api=registry.dev.pulsegrid.sim/pulse-api:v2.4.0',
    );
  return { lines: [], actions: [{ type: 'kube/setImage', env, name: look.wl.name, tag }] };
}

function rollout(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const verb = p.positionals[1];
  const ref = resourceRef(p.positionals.slice(2));
  if (!verb || !ref.type || !ref.name)
    return fail('error: usage: kubectl rollout (status|undo|history) deploy/<name>');
  if (ref.type === 'rollouts')
    return fail(
      `error: "kubectl rollout" works on Deployments. For Argo Rollouts use: kubectl argo rollouts ${verb === 'undo' ? 'undo' : 'get rollout'} ${ref.name}`,
    );
  const look = lookupWorkload(ctx.world, env, p, ref.type, ref.name);
  if (!look.ok) return { lines: look.lines };
  const wl = look.wl;
  if (verb === 'status') {
    const ready = servingPods(wl).filter((x) => x.rsHash === wl.currentRs).length;
    return {
      lines: [
        out(
          ready >= wl.replicas
            ? `deployment "${wl.name}" successfully rolled out`
            : `Waiting for deployment "${wl.name}" rollout to finish: ${ready} of ${wl.replicas} updated replicas are available...`,
        ),
      ],
    };
  }
  if (verb === 'history') {
    return {
      lines: table(
        ['REVISION', 'CHANGE-CAUSE'],
        wl.replicaSets.map((rs, i) => [i + 1, `image ${rs.tag}`]),
      ).map(out),
    };
  }
  if (verb === 'undo')
    return { lines: [], actions: [{ type: 'kube/rolloutUndo', env, name: wl.name }] };
  if (verb === 'restart') {
    return {
      lines: [],
      actions: wl.pods.map((pod) => ({ type: 'kube/deletePod' as const, env, pod: pod.name })),
      quietActions: true,
      after: () => [out(`deployment.apps/${wl.name} restarted`)],
    };
  }
  return fail(`error: unknown rollout command "${verb}"`);
}

/** Supports `{"spec":{"replicas":N}}` and container resource patches. */
function patch(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const ref = resourceRef(p.positionals.slice(1));
  const body = flagStr(p, 'patch', 'p');
  if (!ref.type || !ref.name || !body)
    return fail(
      `error: usage: kubectl patch deploy/<name> --type merge -p '{"spec":{"replicas":3}}'`,
    );
  if (ref.type === 'secrets') return patchSecret(ctx.world, env, ref.name, body);
  if (ref.type === 'persistentvolumes') {
    const m = /"persistentVolumeReclaimPolicy"\s*:\s*"(Retain|Delete)"/.exec(body);
    if (!m)
      return fail(
        `error: only spec.persistentVolumeReclaimPolicy is simulated for PVs, for example -p '{"spec":{"persistentVolumeReclaimPolicy":"Delete"}}'`,
      );
    return {
      lines: [],
      actions: [
        { type: 'kube/patchPv', env, name: ref.name, reclaimPolicy: m[1] as 'Retain' | 'Delete' },
      ],
    };
  }
  const look = lookupWorkload(ctx.world, env, p, ref.type, ref.name);
  if (!look.ok) return { lines: look.lines };
  let doc: unknown;
  try {
    doc = JSON.parse(body);
  } catch {
    return fail('error: unable to parse the patch as JSON');
  }
  const spec = (doc as { spec?: Record<string, unknown> }).spec ?? {};
  const actions: CliResult['actions'] = [];
  if (typeof spec['replicas'] === 'number')
    actions.push({ type: 'kube/scale', env, name: look.wl.name, replicas: spec['replicas'] });
  const containers = (
    spec['template'] as
      | {
          spec?: {
            containers?: {
              image?: string;
              resources?: { requests?: Record<string, string>; limits?: Record<string, string> };
            }[];
          };
        }
      | undefined
  )?.spec?.containers;
  const c0 = containers?.[0];
  if (c0?.image) {
    const tag = c0.image.split(':').pop();
    if (tag) actions.push({ type: 'kube/setImage', env, name: look.wl.name, tag });
  }
  if (c0?.resources) {
    const res: Partial<Resources> = {};
    const rq = c0.resources.requests ?? {};
    const lm = c0.resources.limits ?? {};
    const set = (k: keyof Resources, v: number | null) => {
      if (v !== null) res[k] = v;
    };
    if (rq['cpu']) set('cpuReqM', parseCpu(rq['cpu']));
    if (rq['memory']) set('memReqMi', parseMemory(rq['memory']));
    if (lm['cpu']) set('cpuLimM', parseCpu(lm['cpu']));
    if (lm['memory']) set('memLimMi', parseMemory(lm['memory']));
    if (Object.keys(res).length)
      actions.push({ type: 'kube/patchResources', env, name: look.wl.name, resources: res });
  }
  if (actions.length === 0)
    return fail(
      'error: patch has no simulated fields (spec.replicas, containers[0].image, containers[0].resources)',
    );
  return {
    lines: [],
    actions,
    quietActions: true,
    after: () => [out(`${KIND_LABEL[look.wl.kind]}/${look.wl.name} patched`)],
  };
}

function del(env: EnvId, p: ParsedArgs): CliResult {
  const ref = resourceRef(p.positionals.slice(1));
  if (!ref.type || !ref.name)
    return fail('error: usage: kubectl delete (pod|netpol|pvc|pv) <name>');
  if (ref.type === 'pods')
    return { lines: [], actions: [{ type: 'kube/deletePod', env, pod: ref.name }] };
  if (ref.type === 'networkpolicies')
    return { lines: [], actions: [{ type: 'kube/deleteNetworkPolicy', env, name: ref.name }] };
  const extra = deleteExtra(env, ref.type, ref.name);
  if (extra) return extra;
  return fail(
    `error: deleting ${ref.rawType} is not simulated. Workloads are owned by ArgoCD; change git instead.`,
  );
}

// ---------------------------------------------------------------- exec curl

function exec(ctx: CliContext, env: EnvId, p: ParsedArgs): CliResult {
  const target = p.positionals[1];
  const cmd = p.rest;
  if (!target || cmd.length === 0)
    return fail(
      'error: usage: kubectl exec <pod|deploy/name> -- curl [-m 5] http://<service>:<port>/<path>',
    );
  const c = ctx.world.clusters[env];
  let fromWl: Workload | undefined = findPod(ctx.world, env, target)?.wl;
  if (!fromWl && target.includes('/')) {
    const name = target.split('/')[1] ?? '';
    fromWl = wlByAppName(ctx.world, env, name);
  }
  if (!fromWl) return fail(`Error from server (NotFound): pods "${target}" not found`);
  if (servingPods(fromWl).length === 0 && fromWl.pods.every((x) => !x.ready))
    return fail(`error: unable to upgrade connection: container not ready`);
  if (cmd[0] !== 'curl')
    return fail(`exec: "${cmd[0]}" is not simulated. Only curl is available inside pods.`);
  const cp = parseArgs(cmd.slice(1));
  const url = cp.positionals[0];
  if (!url) return fail('curl: no URL specified');
  const timeoutS = Number(flagStr(cp, 'm', 'max-time') ?? 10) || 10;
  let u: URL;
  try {
    u = new URL(url.includes('://') ? url : `http://${url}`);
  } catch {
    return fail(`curl: (3) URL using bad/illegal format`);
  }
  const host = u.hostname.split('.')[0] ?? '';
  const internal =
    !u.hostname.includes('.') ||
    u.hostname.endsWith('.svc.cluster.local') ||
    u.hostname.endsWith('.svc');
  const exitLines = (code: number, msg: string): CliResult => ({
    lines: [err(msg), err(`command terminated with exit code ${code}`)],
  });
  if (!internal) {
    if (Object.values(HOSTS).includes(u.hostname as (typeof HOSTS)[keyof typeof HOSTS]))
      return { lines: lines('HTTP/1.1 200 OK\n\n{"status":"ok"}') };
    if (!ctx.world.network.natAttached && env !== 'dev')
      return exitLines(
        28,
        `curl: (28) Connection timed out after ${timeoutS * 1000 + 1} milliseconds`,
      );
    return {
      lines: lines(
        'HTTP/1.1 200 OK\ncontent-type: text/plain\n\nok (external endpoint reached via NAT gateway)',
      ),
    };
  }
  if (host === 'opensearch') {
    if (u.port && u.port !== '9200')
      return exitLines(
        7,
        `curl: (7) Failed to connect to ${u.hostname} port ${u.port}: Connection refused`,
      );
    const method = (
      flagStr(cp, 'X', 'request') ?? (flagStr(cp, 'd', 'data') ? 'POST' : 'GET')
    ).toUpperCase();
    return opensearchCurl(ctx.world, method, `${u.pathname}${u.search}`, flagStr(cp, 'd', 'data'));
  }
  if (!isWorkloadName(host)) return exitLines(6, `curl: (6) Could not resolve host: ${u.hostname}`);
  const to = c.workloads[host];
  const port = u.port ? Number(u.port) : to.port;
  if (port !== to.port)
    return exitLines(
      7,
      `curl: (7) Failed to connect to ${u.hostname} port ${port}: Connection refused`,
    );
  if (!canReach(c, fromWl.name, to.name, port))
    return exitLines(
      28,
      `curl: (28) Connection timed out after ${timeoutS * 1000 + 1} milliseconds`,
    );
  if (servingPods(to).length === 0)
    return exitLines(
      7,
      `curl: (7) Failed to connect to ${u.hostname} port ${port}: Connection refused`,
    );
  const silent = cp.flags['s'] === true;
  return {
    lines: [
      ...(silent
        ? []
        : [muted(`* Connected to ${u.hostname} (${clusterIp(env, to.name)}) port ${port}`)]),
      ...(cp.flags['I'] === true
        ? lines('HTTP/1.1 200 OK\ncontent-type: application/json')
        : [out(`{"status":"ok","service":"${to.name}","version":"${to.tag}"}`)]),
    ],
  };
}

// ---------------------------------------------------------------- config

function config(ctx: CliContext, p: ParsedArgs): CliResult {
  const verb = p.positionals[1];
  const cur = ctx.world.session.kubeContext;
  if (verb === 'get-contexts') {
    return {
      lines: table(
        ['CURRENT', 'NAME', 'CLUSTER', 'AUTHINFO', 'NAMESPACE'],
        (['dev', 'stage', 'prod'] as EnvId[]).map((e) => [
          e === cur ? '*' : '',
          e,
          ctx.world.clusters[e].name,
          `oncall@${e}`,
          'pulsegrid',
        ]),
      ).map(out),
    };
  }
  if (verb === 'current-context') return { lines: [out(cur)] };
  if (verb === 'use-context') {
    const e = p.positionals[2];
    if (e !== 'dev' && e !== 'stage' && e !== 'prod')
      return fail(`error: no context exists with the name: "${e ?? ''}"`);
    return { lines: [], actions: [{ type: 'session/useContext', env: e }] };
  }
  return fail(
    'error: usage: kubectl config (get-contexts|current-context|use-context <dev|stage|prod>)',
  );
}

// ---------------------------------------------------------------- entry

export function kubectlCommand(ctx: CliContext): CliResult {
  const p = ctx.args;
  const sub = p.positionals[0];
  if (!sub || sub === 'help' || hasFlag(p, 'help', 'h')) {
    return {
      lines: lines(
        'kubectl controls the PulseGrid clusters (dev-k3s, stage, prod).\n\nUsage: kubectl [--context=dev|stage|prod] [-n namespace] <command>\n\nCommands: get, describe, logs, top, scale, set image, rollout, patch, delete, exec, config, argo rollouts',
      ),
    };
  }
  if (sub === 'argo') {
    if (p.positionals[1] !== 'rollouts')
      return fail('error: unknown plugin. Did you mean "kubectl argo rollouts"?');
    return rolloutsCommand({ ...ctx, args: { ...p, positionals: p.positionals.slice(2) } });
  }
  if (sub === 'config') return config(ctx, p);
  if (sub === 'version')
    return {
      lines: lines(
        `Client Version: v1.30.4\nServer Version: ${ctx.world.clusters[ctx.world.session.kubeContext].version}`,
      ),
    };
  if (sub === 'cluster-info')
    return {
      lines: [
        out(
          `Kubernetes control plane for ${ctx.world.clusters[ctx.world.session.kubeContext].name} is running`,
        ),
      ],
    };
  if (sub === 'edit') {
    return fail(
      'kubectl edit opens an interactive editor, which this terminal does not have.\nUse kubectl patch, or better, change values.yaml in the Config tab so git stays the source of truth.',
    );
  }
  if (sub === 'create' && p.positionals[1] === 'job') {
    const envRes = resolveEnv(ctx.world, p);
    return envRes.ok ? createJob(envRes.env, p) : fail(envRes.error);
  }
  if (sub === 'apply' || sub === 'create') {
    return fail(
      `kubectl ${sub} is not simulated. PulseGrid is managed by ArgoCD: commit the change to git (Config tab) and let ArgoCD apply it.`,
    );
  }
  const envRes = resolveEnv(ctx.world, p);
  if (!envRes.ok) return fail(envRes.error);
  const env = envRes.env;
  switch (sub) {
    case 'get':
      return get(ctx, env, p);
    case 'describe':
      return describe(ctx, env, p);
    case 'logs':
      return logs(ctx, env, p);
    case 'top':
      return top(ctx, env, p);
    case 'scale':
      return scale(ctx, env, p);
    case 'set':
      return setImage(ctx, env, p);
    case 'rollout':
      return rollout(ctx, env, p);
    case 'patch':
      return patch(ctx, env, p);
    case 'delete':
      return del(env, p);
    case 'exec':
      return exec(ctx, env, p);
  }
  const s = suggest(sub, KUBECTL_SUBCOMMANDS);
  return fail(
    `error: unknown command "${sub}" for "kubectl"${s ? `\n\nDid you mean this?\n\t${s}` : ''}`,
  );
}
