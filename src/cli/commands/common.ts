/** Helpers shared by command handlers. */
import { WORKLOAD_NAMES } from '../../sim/world/schema';
import type { EnvId, Pod, Workload, WorkloadName, World } from '../../sim/world/types';
import { flagStr, type ParsedArgs } from '../parse';
import { CONTEXTS } from '../types';

export type EnvResult = { ok: true; env: EnvId } | { ok: false; error: string };

export function resolveEnv(world: World, args: ParsedArgs): EnvResult {
  const ctx = flagStr(args, 'context');
  if (ctx === undefined) return { ok: true, env: world.session.kubeContext };
  if ((CONTEXTS as string[]).includes(ctx)) return { ok: true, env: ctx as EnvId };
  return {
    ok: false,
    error: `error: context "${ctx}" does not exist. Contexts: ${CONTEXTS.join(', ')}`,
  };
}

export function isWorkloadName(s: string): s is WorkloadName {
  return (WORKLOAD_NAMES as readonly string[]).includes(s);
}

/** Finds a pod by exact name in an env. */
export function findPod(
  world: World,
  env: EnvId,
  name: string,
): { wl: Workload; pod: Pod } | undefined {
  for (const wl of Object.values(world.clusters[env].workloads)) {
    const pod = wl.pods.find((p) => p.name === name);
    if (pod) return { wl, pod };
  }
  return undefined;
}

export function allPods(world: World, env: EnvId): { wl: Workload; pod: Pod }[] {
  return Object.values(world.clusters[env].workloads).flatMap((wl) =>
    wl.pods.map((pod) => ({ wl, pod })),
  );
}

/** `-l app=pulse-api` → workload name filter. Only `app=` selectors are supported. */
export function selectorApp(
  args: ParsedArgs,
): { ok: true; app?: string } | { ok: false; error: string } {
  const sel = flagStr(args, 'selector', 'l');
  if (sel === undefined) return { ok: true };
  const m = /^app(?:\.kubernetes\.io\/name)?=([\w-]+)$/.exec(sel);
  if (!m)
    return { ok: false, error: `error: only app=<name> selectors are simulated (got "${sel}")` };
  return { ok: true, app: m[1] };
}

export function nsFlag(args: ParsedArgs): { all: boolean; ns: string } {
  const all = args.flags['A'] === true || args.flags['all-namespaces'] === true;
  return { all, ns: flagStr(args, 'namespace', 'n') ?? 'pulsegrid' };
}

export function podReady(p: Pod): string {
  return `${p.ready ? 1 : 0}/1`;
}

export function podStatus(p: Pod): string {
  if (!p.node) return 'Pending';
  if (p.phase === 'ContainerCreating') return 'ContainerCreating';
  if (!p.ready && p.lastTermination?.reason === 'OOMKilled')
    return p.phase === 'CrashLoopBackOff' ? 'CrashLoopBackOff' : 'OOMKilled';
  return p.phase;
}

/** Service ClusterIPs come from the reserved 10.50.7.0/24 block (dev .10+, stage .40+, prod .70+). */
export function clusterIp(env: EnvId, name: WorkloadName): string {
  const base = { dev: 10, stage: 40, prod: 70 }[env];
  return `10.50.7.${base + WORKLOAD_NAMES.indexOf(name)}`;
}
