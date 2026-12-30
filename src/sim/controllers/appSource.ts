/**
 * What an ArgoCD app owns, by kind. 'workload' apps render one Deployment or Rollout (plus its
 * NetworkPolicy) from values.yaml; 'jobs' apps render the env's CronJobs. The ArgoCD controller,
 * the CLI, and the UI use these helpers so they never branch on app kind themselves.
 */
import { fileAt } from '../world/git';
import { parseJobsValues, renderJobsValues, type JobsValues } from '../world/opsConfig';
import type { ArgoApp, World } from '../world/types';
import { parseValues, renderValues, type AppValues } from '../world/values';
import { applyValues, computeDrift, liveValues, type DriftItem } from './apply';
import { applyJobs, jobsDrift, jobsHealth, liveJobs } from './jobs';
import { appHealth } from './health';

export type Desired =
  | { ok: true; kind: 'workload'; values: AppValues }
  | { ok: true; kind: 'jobs'; jobs: JobsValues }
  | { ok: false; error: string; line?: number };

export function parseDesired(app: ArgoApp, text: string): Desired {
  if (app.kind === 'jobs') {
    const r = parseJobsValues(text);
    return r.ok ? { ok: true, kind: 'jobs', jobs: r.value } : r;
  }
  const r = parseValues(text);
  return r.ok ? { ok: true, kind: 'workload', values: r.values } : r;
}

export function desiredOf(w: World, app: ArgoApp, revision: string = w.git.remoteHead): Desired {
  const text = fileAt(w.git, revision, app.path);
  if (text === undefined)
    return { ok: false, error: `path ${app.path} does not exist at ${revision}` };
  return parseDesired(app, text);
}

export function driftOf(w: World, app: ArgoApp, d: Desired): DriftItem[] {
  if (!d.ok) return [];
  const c = w.clusters[app.env];
  if (d.kind === 'jobs') return jobsDrift(d.jobs, liveJobs(c));
  return app.workload ? computeDrift(d.values, liveValues(c, app.workload)) : [];
}

export function applyDesired(w: World, app: ArgoApp, d: Desired): void {
  if (!d.ok) return;
  const c = w.clusters[app.env];
  if (d.kind === 'jobs') applyJobs(c, d.jobs, w.tick);
  else if (app.workload) applyValues(c, app.workload, d.values, w.tick);
}

export function healthOf(w: World, app: ArgoApp): ArgoApp['health'] {
  const c = w.clusters[app.env];
  if (app.kind === 'jobs') return jobsHealth(c);
  return app.workload ? appHealth(c.workloads[app.workload]) : 'Missing';
}

/** Live and desired rendered in the same format, for `argocd app diff`. */
export function diffTexts(
  w: World,
  app: ArgoApp,
): { ok: true; live: string; git: string } | { ok: false; error: string } {
  const d = desiredOf(w, app);
  if (!d.ok) return d;
  const c = w.clusters[app.env];
  if (d.kind === 'jobs')
    return {
      ok: true,
      live: renderJobsValues(app.env, liveJobs(c)),
      git: renderJobsValues(app.env, d.jobs),
    };
  if (!app.workload) return { ok: false, error: 'app has no workload' };
  return {
    ok: true,
    live: renderValues(app.workload, app.env, liveValues(c, app.workload)),
    git: renderValues(app.workload, app.env, d.values),
  };
}

/** Namespace shown for the app's resources. */
export function appNamespace(w: World, app: ArgoApp): string {
  return app.workload ? w.clusters[app.env].workloads[app.workload].namespace : 'pulsegrid';
}
