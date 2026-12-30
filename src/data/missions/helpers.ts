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

/** File content from a Commit & Push of `path`, if that is what the entry is. */
export function pushedFile(e: ActionLogEntry, path: string): string | undefined {
  if (e.type !== 'git/commitAndPush' || payload(e)['path'] !== path) return undefined;
  return String(payload(e)['content'] ?? '');
}

/** Any content the learner committed (Config editor or git commit), with its path. */
export function committedContents(e: ActionLogEntry): { path: string; content: string }[] {
  if (e.type === 'git/commitAndPush')
    return [
      { path: String(payload(e)['path'] ?? ''), content: String(payload(e)['content'] ?? '') },
    ];
  if (e.type === 'git/editFile')
    return [
      { path: String(payload(e)['path'] ?? ''), content: String(payload(e)['content'] ?? '') },
    ];
  return [];
}

/** The learner's own actions since Start incident (for objectives that need "did they look"). */
export function learnerActions(w: World): ActionLogEntry[] {
  const start = w.mission?.startTick;
  if (start === null || start === undefined) return [];
  return w.actionLog.filter((e) => e.tick >= start && (e.source === 'cli' || e.source === 'ui'));
}

/** Text of a repo file at origin/main. */
export function gitFile(w: World, path: string): string | undefined {
  return fileAt(w.git, w.git.remoteHead, path);
}
