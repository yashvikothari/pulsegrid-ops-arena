/**
 * Applying desired state (from git) to live objects, and reading live state back as values.
 * Shared by the ArgoCD controller, sync completion, and selfHeal.
 */
import { baselineValues } from '../world/baseline';
import type { Cluster, EnvId, NetworkPolicy, Workload, WorkloadName } from '../world/types';
import type { AppValues } from '../world/values';
import { ensureReplicaSet, namespaceOf } from './kube';

export function policyName(name: WorkloadName): string {
  return `${name}-ingress`;
}

export function liveValues(c: Cluster, name: WorkloadName): AppValues {
  const w = c.workloads[name];
  const pol = c.networkPolicies.find((p) => p.name === policyName(name));
  return {
    image: { repository: w.image, tag: w.tag },
    replicaCount: w.replicas,
    resources: { ...w.resources },
    networkPolicy: pol
      ? {
          enabled: true,
          ingress: pol.ingress.map((r) => ({
            from: r.from.map((p) => ({ ...p })),
            ports: [...r.ports],
          })),
        }
      : { enabled: false, ingress: [] },
    ...(w.rollout
      ? {
          rollout: {
            strategy: 'blueGreen' as const,
            autoPromotionEnabled: w.rollout.autoPromotionEnabled,
          },
        }
      : {}),
  };
}

export interface DriftItem {
  field: string;
  desired: string;
  live: string;
}

const fmtPolicy = (np: AppValues['networkPolicy']) =>
  np.enabled ? JSON.stringify(np.ingress) : 'disabled';

/** Fields where live state differs from git. */
export function computeDrift(desired: AppValues, live: AppValues): DriftItem[] {
  const out: DriftItem[] = [];
  const add = (field: string, d: unknown, l: unknown) => {
    if (String(d) !== String(l)) out.push({ field, desired: String(d), live: String(l) });
  };
  add('image.tag', desired.image.tag, live.image.tag);
  add('replicaCount', desired.replicaCount, live.replicaCount);
  add('resources.requests.cpu', `${desired.resources.cpuReqM}m`, `${live.resources.cpuReqM}m`);
  add(
    'resources.requests.memory',
    `${desired.resources.memReqMi}Mi`,
    `${live.resources.memReqMi}Mi`,
  );
  add('resources.limits.cpu', `${desired.resources.cpuLimM}m`, `${live.resources.cpuLimM}m`);
  add('resources.limits.memory', `${desired.resources.memLimMi}Mi`, `${live.resources.memLimMi}Mi`);
  add('networkPolicy', fmtPolicy(desired.networkPolicy), fmtPolicy(live.networkPolicy));
  if (desired.rollout || live.rollout) {
    add(
      'rollout.autoPromotionEnabled',
      desired.rollout?.autoPromotionEnabled ?? '-',
      live.rollout?.autoPromotionEnabled ?? '-',
    );
  }
  return out;
}

/** Writes desired values onto the live workload and its NetworkPolicy. */
export function applyValues(c: Cluster, name: WorkloadName, v: AppValues, tick: number): void {
  const w: Workload = c.workloads[name];
  w.image = v.image.repository;
  w.tag = v.image.tag;
  w.replicas = v.replicaCount;
  w.resources = { ...v.resources };
  w.currentRs = ensureReplicaSet(w, tick);
  if (w.rollout && v.rollout) w.rollout.autoPromotionEnabled = v.rollout.autoPromotionEnabled;
  upsertPolicy(c, name, v.networkPolicy, tick);
}

export function upsertPolicy(
  c: Cluster,
  name: WorkloadName,
  np: AppValues['networkPolicy'],
  tick: number,
): void {
  const pname = policyName(name);
  const idx = c.networkPolicies.findIndex((p) => p.name === pname);
  if (!np.enabled) {
    if (idx >= 0) c.networkPolicies.splice(idx, 1);
    return;
  }
  const policy: NetworkPolicy = {
    name: pname,
    namespace: namespaceOf(name),
    podSelector: { app: name },
    policyTypes: ['Ingress'],
    ingress: np.ingress.map((r) => ({ from: r.from.map((p) => ({ ...p })), ports: [...r.ports] })),
    createdTick: idx >= 0 ? (c.networkPolicies[idx]?.createdTick ?? tick) : tick,
  };
  if (idx >= 0) c.networkPolicies[idx] = policy;
  else c.networkPolicies.push(policy);
}

export function baselineFor(name: WorkloadName, env: EnvId): AppValues {
  return baselineValues(name, env);
}
