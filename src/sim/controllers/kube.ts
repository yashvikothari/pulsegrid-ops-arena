/**
 * Kubernetes controller model (design.md §8.2c): ReplicaSets, pod reconciliation,
 * scheduling by requests, readiness, CPU throttling, OOM kills, and NetworkPolicy reachability.
 * All functions mutate a World draft or are pure reads.
 */
import { cidrContains, ipv4ToInt, POD_CIDRS } from '../../data/network';
import type { Rng } from '../engine/rng';
import { APP_NAMESPACE } from '../world/baseline';
import { pushEvent } from '../world/events';
import { KUBE_ALPHABET, kubeHash } from '../world/hash';
import type { Cluster, EnvId, Pod, Resources, Workload, WorkloadName, World } from '../world/types';

/** Ticks a new container takes from scheduling to Ready. */
export const STARTUP_TICKS = 2;
/** Ticks of back-off after a container is killed. */
export const RESTART_BACKOFF_TICKS = 2;
/** Period of the per-pod memory sawtooth, in ticks. */
export const MEM_PERIOD_TICKS = 10;

export function rsHashFor(name: WorkloadName, tag: string, r: Resources): string {
  return kubeHash(`${name}|${tag}|${r.cpuReqM}|${r.cpuLimM}|${r.memReqMi}|${r.memLimMi}`, 10);
}

/** Records the pod template as a ReplicaSet (if new) and returns its hash. */
export function ensureReplicaSet(w: Workload, tick: number): string {
  const hash = rsHashFor(w.name, w.tag, w.resources);
  if (!w.replicaSets.some((rs) => rs.hash === hash)) {
    w.replicaSets.push({ hash, tag: w.tag, resources: { ...w.resources }, createdTick: tick });
    if (w.replicaSets.length > 10) w.replicaSets.splice(0, w.replicaSets.length - 10);
  }
  return hash;
}

export function enforcesNetworkPolicy(c: Pick<Cluster, 'cni'>): boolean {
  return c.cni !== 'flannel';
}

/**
 * Whether `from` pods can open a connection to `to` on `port`.
 * Flannel ignores NetworkPolicy, so everything is reachable there (R18.1).
 */
export function canReach(
  c: Cluster,
  from: WorkloadName,
  to: WorkloadName,
  port: number,
  fromNamespace: string = c.workloads[from].namespace,
): boolean {
  if (!enforcesNetworkPolicy(c)) return true;
  const policies = c.networkPolicies.filter(
    (p) =>
      p.podSelector.app === to &&
      p.policyTypes.includes('Ingress') &&
      p.namespace === c.workloads[to].namespace,
  );
  if (policies.length === 0) return true;
  return policies.some((p) =>
    p.ingress.some(
      (rule) =>
        (rule.from.length === 0 ||
          rule.from.some(
            (peer) =>
              (peer.app === undefined || peer.app === from) &&
              (peer.namespace === undefined || peer.namespace === fromNamespace) &&
              (peer.app !== undefined || peer.namespace !== undefined),
          )) &&
        (rule.ports.length === 0 || rule.ports.includes(port)),
    ),
  );
}

/** Pod counts each ReplicaSet should have right now. */
export function desiredPodSets(w: Workload): Map<string, number> {
  const sets = new Map<string, number>();
  if (w.kind === 'Rollout' && w.rollout) {
    sets.set(w.rollout.activeRs, w.replicas);
    if (w.rollout.previewRs && w.rollout.previewRs !== w.rollout.activeRs)
      sets.set(w.rollout.previewRs, w.replicas);
  } else {
    sets.set(w.currentRs, w.replicas);
  }
  return sets;
}

export function readyPods(w: Workload, hash?: string): Pod[] {
  return w.pods.filter((p) => p.ready && (hash === undefined || p.rsHash === hash));
}

/** Pods that receive traffic: active ReplicaSet for Rollouts, all ready pods otherwise. */
export function servingPods(w: Workload): Pod[] {
  if (w.kind === 'Rollout' && w.rollout) return readyPods(w, w.rollout.activeRs);
  return readyPods(w);
}

function nextPodIp(c: Cluster): string | null {
  const cidr = POD_CIDRS[c.env];
  const base = ipv4ToInt(cidr.split('/')[0] ?? '');
  if (base === null) return null;
  const used = new Set<string>();
  for (const wl of Object.values(c.workloads)) for (const p of wl.pods) if (p.ip) used.add(p.ip);
  for (let i = 1; i < 127; i++) {
    const n = base + i;
    const ip = [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
    if (!used.has(ip) && cidrContains(cidr, ip)) return ip;
  }
  return null;
}

function podSuffix(rng: Rng): string {
  let s = '';
  for (let i = 0; i < 5; i++) s += KUBE_ALPHABET[rng.int(KUBE_ALPHABET.length)];
  return s;
}

export function newPod(w: Workload, hash: string, tick: number, rng: Rng): Pod {
  const rs = w.replicaSets.find((r) => r.hash === hash);
  return {
    name: `${w.name}-${hash}-${podSuffix(rng)}`,
    rsHash: hash,
    tag: rs?.tag ?? w.tag,
    node: null,
    ip: null,
    phase: 'Pending',
    ready: false,
    readyAtTick: Number.MAX_SAFE_INTEGER,
    restarts: 0,
    createdTick: tick,
    startedTick: tick,
    cpuM: 0,
    memMi: 0,
    secretValues: {},
  };
}

function resourcesOf(w: Workload, hash: string): Resources {
  return w.replicaSets.find((r) => r.hash === hash)?.resources ?? w.resources;
}

/** Sum of requests already placed on each node. */
export function nodeRequests(
  c: Cluster,
): Map<string, { cpuM: number; memMi: number; cpuLimM: number; memLimMi: number }> {
  const totals = new Map(
    c.nodes.map((n) => [n.name, { cpuM: 0, memMi: 0, cpuLimM: 0, memLimMi: 0 }]),
  );
  for (const w of Object.values(c.workloads)) {
    for (const p of w.pods) {
      if (!p.node) continue;
      const t = totals.get(p.node);
      if (!t) continue;
      const r = resourcesOf(w, p.rsHash);
      t.cpuM += r.cpuReqM;
      t.memMi += r.memReqMi;
      t.cpuLimM += r.cpuLimM;
      t.memLimMi += r.memLimMi;
    }
  }
  return totals;
}

/** Places pending pods on the node with the most free memory request capacity that fits. */
export function schedulePending(world: World, c: Cluster, tick: number): void {
  const totals = nodeRequests(c);
  for (const w of Object.values(c.workloads)) {
    for (const p of w.pods) {
      if (p.node) continue;
      const r = resourcesOf(w, p.rsHash);
      let best: { name: string; free: number } | null = null;
      for (const n of c.nodes) {
        const t = totals.get(n.name);
        if (!t) continue;
        const freeMem = n.memAllocMi - t.memMi;
        const freeCpu = n.cpuAllocM - t.cpuM;
        if (freeMem >= r.memReqMi && freeCpu >= r.cpuReqM && (!best || freeMem > best.free)) {
          best = { name: n.name, free: freeMem };
        }
      }
      if (!best) {
        if (p.createdTick === tick) {
          pushEvent(world, {
            level: 'warn',
            source: 'kube',
            env: c.env,
            reason: 'FailedScheduling',
            object: `pod/${p.name}`,
            message: `0/${c.nodes.length} nodes are available: ${c.nodes.length} Insufficient memory or cpu (requests ${r.memReqMi}Mi, ${r.cpuReqM}m).`,
          });
        }
        continue;
      }
      const t = totals.get(best.name);
      if (t) {
        t.memMi += r.memReqMi;
        t.cpuM += r.cpuReqM;
      }
      p.node = best.name;
      p.ip = nextPodIp(c);
      p.phase = 'ContainerCreating';
      p.startedTick = tick;
      p.readyAtTick = tick + STARTUP_TICKS;
      pushEvent(world, {
        level: 'info',
        source: 'kube',
        env: c.env,
        reason: 'Scheduled',
        object: `pod/${p.name}`,
        message: `Successfully assigned ${w.namespace}/${p.name} to ${best.name}`,
      });
    }
  }
}

/** Creates missing pods and removes surplus or outdated ones. */
/** Values a container reads from Secrets when it starts (env vars are fixed after that). */
export function readSecrets(c: Cluster, w: Workload): Record<string, string> {
  const out: Record<string, string> = {};
  for (const ref of w.secretRefs) {
    const v = c.secrets[ref.secretName]?.data[ref.key];
    if (v !== undefined) out[`${ref.secretName}/${ref.key}`] = v;
  }
  return out;
}

export function reconcileWorkload(
  world: World,
  c: Cluster,
  w: Workload,
  tick: number,
  rng: Rng,
): void {
  const sets = desiredPodSets(w);
  // Surplus pods within a desired ReplicaSet: remove the newest first.
  for (const [hash, count] of sets) {
    const pods = w.pods
      .filter((p) => p.rsHash === hash)
      .sort((a, b) => b.createdTick - a.createdTick);
    const surplus = pods.length - count;
    if (surplus > 0) {
      const remove = new Set(pods.slice(0, surplus).map((p) => p.name));
      w.pods = w.pods.filter((p) => !remove.has(p.name));
    }
    for (let i = pods.length; i < count; i++) {
      const pod = newPod(w, hash, tick, rng);
      pod.secretValues = readSecrets(c, w);
      w.pods.push(pod);
    }
  }
  // Pods from ReplicaSets that are no longer desired.
  const outdated = w.pods.filter((p) => !sets.has(p.rsHash));
  if (outdated.length === 0) return;
  if (w.kind === 'Rollout') {
    // Blue-Green: the old active set is scaled down as soon as it is no longer desired.
    w.pods = w.pods.filter((p) => sets.has(p.rsHash));
    return;
  }
  // Rolling update (maxSurge 25%, maxUnavailable 25%, at least 1): old pods go once the new
  // set is ready, or early while enough pods stay available. Without the early path, new pods
  // that cannot fit next to the old ones would wait forever.
  const target = sets.get(w.currentRs) ?? 0;
  const newReady = readyPods(w, w.currentRs).length;
  if (newReady < target) {
    const maxUnavailable = Math.max(1, Math.floor(target * 0.25));
    const available = readyPods(w).length;
    let removable = Math.max(0, available - (target - maxUnavailable));
    // Not-ready old pods serve nothing, so they can always go.
    const order = [...outdated].sort(
      (a, b) => Number(a.ready) - Number(b.ready) || a.createdTick - b.createdTick,
    );
    const remove = new Set<string>();
    for (const p of order) {
      if (!p.ready) remove.add(p.name);
      else if (removable > 0) {
        remove.add(p.name);
        removable--;
      }
    }
    if (remove.size > 0) w.pods = w.pods.filter((p) => !remove.has(p.name));
    return;
  }
  {
    w.pods = w.pods.filter((p) => sets.has(p.rsHash));
    if (target > 0) {
      pushEvent(world, {
        level: 'info',
        source: 'kube',
        env: c.env,
        reason: 'ScalingReplicaSet',
        object: `deployment/${w.name}`,
        message: `Scaled down old ReplicaSets of ${w.name}; ${w.name}-${w.currentRs} has ${target} ready`,
      });
    }
  }
}

/** Moves pods through ContainerCreating → Running → Ready, and out of back-off. */
export function updateReadiness(w: Workload, tick: number): void {
  for (const p of w.pods) {
    if (!p.node) continue;
    if (tick >= p.readyAtTick) {
      p.phase = 'Running';
      p.ready = true;
    }
  }
}

export interface UsageInput {
  /** Requests per second this workload serves across all serving pods. */
  rps: number;
}

/** Per-pod CPU and memory from load, with a staggered memory sawtooth. */
export function applyUsage(
  w: Workload,
  input: UsageInput,
  tick: number,
  rng: Rng,
): { throttlePct: number } {
  const serving = servingPods(w);
  const perPodRps = serving.length > 0 ? input.rps / serving.length : 0;
  let demand = 0;
  let used = 0;
  for (const p of w.pods) {
    const r = resourcesOf(w, p.rsHash);
    if (!p.node || p.phase === 'ContainerCreating') {
      p.cpuM = 0;
      p.memMi = p.node ? w.profile.memBaseMi * 0.3 : 0;
      continue;
    }
    const isServing = serving.includes(p);
    const podRps = isServing ? perPodRps : 0;
    const cpuDemand = rng.jitter(w.profile.cpuBaseM + podRps * w.profile.cpuMPerRps, 0.03);
    demand += cpuDemand;
    p.cpuM = Math.min(cpuDemand, r.cpuLimM);
    used += p.cpuM;
    const offset = kubeHashOffset(p.name);
    const phase = ((tick - p.startedTick + offset) % MEM_PERIOD_TICKS) / MEM_PERIOD_TICKS;
    const base = w.profile.memBaseMi + podRps * w.profile.memMiPerRps;
    p.memMi = rng.jitter(base * (1 + w.profile.memSpikeFrac * phase), 0.02);
  }
  return { throttlePct: demand > 0 ? Math.max(0, (demand - used) / demand) : 0 };
}

function kubeHashOffset(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % MEM_PERIOD_TICKS;
}

function killPod(world: World, c: Cluster, w: Workload, p: Pod, tick: number, why: string): void {
  p.restarts += 1;
  p.lastTermination = { reason: 'OOMKilled', exitCode: 137, tick };
  p.ready = false;
  p.startedTick = tick;
  p.readyAtTick = tick + RESTART_BACKOFF_TICKS;
  p.phase = p.restarts >= 3 ? 'CrashLoopBackOff' : 'Running';
  p.memMi = w.profile.memBaseMi * 0.3;
  p.cpuM = 0;
  pushEvent(world, {
    level: 'warn',
    source: 'kube',
    env: c.env,
    reason: 'OOMKilled',
    object: `pod/${p.name}`,
    message: why,
  });
}

/**
 * Container OOM (usage > limit) and node memory pressure (sum of usage > allocatable).
 * Returns OOM kills per workload for this tick.
 */
export function enforceMemory(world: World, c: Cluster, tick: number): Map<WorkloadName, number> {
  const kills = new Map<WorkloadName, number>();
  const count = (n: WorkloadName) => kills.set(n, (kills.get(n) ?? 0) + 1);
  for (const w of Object.values(c.workloads)) {
    for (const p of w.pods) {
      if (!p.node || !p.ready) continue;
      const r = resourcesOf(w, p.rsHash);
      if (p.memMi > r.memLimMi) {
        killPod(
          world,
          c,
          w,
          p,
          tick,
          `Container ${w.name} exceeded its memory limit (${Math.round(p.memMi)}Mi > ${r.memLimMi}Mi).`,
        );
        count(w.name);
      }
    }
  }
  for (const node of c.nodes) {
    for (let guard = 0; guard < 10; guard++) {
      const onNode: { w: Workload; p: Pod; over: number }[] = [];
      let total = 0;
      for (const w of Object.values(c.workloads)) {
        for (const p of w.pods) {
          if (p.node !== node.name) continue;
          total += p.memMi;
          if (p.ready) onNode.push({ w, p, over: p.memMi - resourcesOf(w, p.rsHash).memReqMi });
        }
      }
      if (total <= node.memAllocMi || onNode.length === 0) break;
      onNode.sort((a, b) => b.over - a.over);
      const victim = onNode[0];
      if (!victim) break;
      killPod(
        world,
        c,
        victim.w,
        victim.p,
        tick,
        `Node ${node.name} ran out of memory (${Math.round(total)}Mi used of ${node.memAllocMi}Mi allocatable). The kernel killed the container using the most memory above its request.`,
      );
      count(victim.w.name);
    }
  }
  return kills;
}

export function clusterFor(world: World, env: EnvId): Cluster {
  return world.clusters[env];
}

export function namespaceOf(name: WorkloadName): string {
  return name === 'traefik' ? 'traefik' : APP_NAMESPACE;
}
