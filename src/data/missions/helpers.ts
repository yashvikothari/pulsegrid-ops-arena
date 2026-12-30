/** Small read helpers shared by mission data files. */
import { fileAt } from '../../sim/world/git';
import type { ActionLogEntry, EnvId, World, WorkloadName } from '../../sim/world/types';
import { parseValues, valuesPath, type AppValues } from '../../sim/world/values';

/** Values for an app at origin/main (what ArgoCD deploys). */
export function gitValues(w: World, name: WorkloadName, env: EnvId): AppValues | undefined {
  const text = fileAt(w.git, w.git.remoteHead, valuesPath(name, env));
  if (text === undefined) return undefined;
  const r = parseValues(text);
  return r.ok ? r.values : undefined;
}

export function payload(e: ActionLogEntry): Record<string, unknown> {
  return e.action;
}

/** Parsed values from a Commit & Push entry for the given file, if that is what the entry is. */
export function pushedValues(
  e: ActionLogEntry,
  name: WorkloadName,
  env: EnvId,
): AppValues | undefined {
  if (e.type !== 'git/commitAndPush' || payload(e)['path'] !== valuesPath(name, env))
    return undefined;
  const r = parseValues(String(payload(e)['content'] ?? ''));
  return r.ok ? r.values : undefined;
}

export function targets(e: ActionLogEntry, env: EnvId, name: WorkloadName): boolean {
  const a = payload(e);
  return a['env'] === env && a['name'] === name;
}
