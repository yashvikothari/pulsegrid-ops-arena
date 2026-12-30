/**
 * CronJobs, S3 lifecycle, and storage accounting (Phase 2). Generic platform behavior: each
 * CronJob runs one of a few task kinds, and missions only change their configuration.
 */
import { pushEvent } from '../world/events';
import type { JobSpec, JobsValues } from '../world/opsConfig';
import type { Bucket, Cluster, CronJob, EnvId, World } from '../world/types';

/** A simulated day for jobs and lifecycle rules, in ticks (so daily jobs are visible). */
export const JOB_DAY_TICKS = 6;
/** ListObjectVersions throughput used by the quota scan (keys per second). */
export const LIST_KEYS_PER_SEC = 4000;
const DUMP_BYTES = 3_400_000_000;
const RUNS_KEPT = 5;

/** Ticks between runs for a cron expression: every-N-minutes 1, hourly 3, otherwise daily. */
export function schedulePeriodTicks(schedule: string): number {
  const [min = '', hour = ''] = schedule.trim().split(/\s+/);
  if (min.startsWith('*/') || min === '*') return 1;
  if (hour === '*' || schedule.trim() === '@hourly')
    return Math.max(1, Math.round(JOB_DAY_TICKS / 2));
  return JOB_DAY_TICKS;
}

export function bucketVersionCount(b: Bucket): number {
  return (
    Object.values(b.objects).reduce((s, v) => s + v.length, 0) +
    b.archive.noncurrentVersions +
    b.archive.deleteMarkers
  );
}

export function bucketGb(b: Bucket): { current: number; noncurrent: number } {
  let current = 0;
  let noncurrent = b.archive.noncurrentGb;
  for (const versions of Object.values(b.objects)) {
    versions.forEach((v, i) => {
      if (v.isDeleteMarker) return;
      if (i === 0) current += v.size / 1e9;
      else noncurrent += v.size / 1e9;
    });
  }
  return { current, noncurrent };
}

function isBucket(w: World, name: string | undefined): name is keyof World['data']['s3'] {
  return !!name && name in w.data.s3;
}

interface TaskResult {
  ok: boolean;
  durationSec: number;
  log: string[];
}

function runTask(w: World, env: EnvId, cj: CronJob, runId: number): TaskResult {
  const c = w.clusters[env];
  const bucketName = cj.bucket;
  switch (cj.task) {
    case 'pg-dump': {
      if (!isBucket(w, bucketName))
        return {
          ok: false,
          durationSec: 1,
          log: [`error: bucket ${bucketName ?? '(none)'} not found`],
        };
      const key = `pg/daily-${String(1000 + runId).padStart(4, '0')}.dump`;
      const b = w.data.s3[bucketName];
      b.objects[key] = [
        {
          versionId: `bk${w.tick.toString(36)}FAKE${runId}`,
          size: DUMP_BYTES,
          tick: w.tick,
          isDeleteMarker: false,
        },
        ...(b.objects[key] ?? []),
      ];
      return {
        ok: true,
        durationSec: 840,
        log: [
          `pg_dump: dumping pulsegrid (prod) through PgBouncer`,
          `upload: s3://${bucketName}/${key} (3.4 GB)`,
          'done',
        ],
      };
    }
    case 's3-retention': {
      if (!isBucket(w, bucketName))
        return {
          ok: false,
          durationSec: 1,
          log: [`error: bucket ${bucketName ?? '(none)'} not found`],
        };
      const b = w.data.s3[bucketName];
      const keep = (cj.keepDays ?? 7) * JOB_DAY_TICKS;
      const log = [
        `retention: deleting dumps older than ${cj.keepDays ?? 7} days from s3://${bucketName}/pg/`,
      ];
      let n = 0;
      for (const [key, versions] of Object.entries(b.objects)) {
        const latest = versions[0];
        if (
          !key.startsWith('pg/') ||
          !latest ||
          latest.isDeleteMarker ||
          w.tick - latest.tick <= keep
        )
          continue;
        n++;
        if (b.versioning === 'Enabled') {
          versions.unshift({
            versionId: `dm${w.tick.toString(36)}FAKE${n}`,
            size: 0,
            tick: w.tick,
            isDeleteMarker: true,
          });
          log.push(`delete: s3://${bucketName}/${key}`);
        } else {
          delete b.objects[key];
          log.push(`delete: s3://${bucketName}/${key}`);
        }
      }
      log.push(
        n === 0
          ? 'nothing to delete'
          : `deleted ${n} object(s). (On a versioned bucket a delete only adds a delete marker.)`,
      );
      return { ok: true, durationSec: 12, log };
    }
    case 's3-quota-scan': {
      if (!isBucket(w, bucketName))
        return {
          ok: false,
          durationSec: 1,
          log: [`error: bucket ${bucketName ?? '(none)'} not found`],
        };
      const b = w.data.s3[bucketName];
      const versions = bucketVersionCount(b);
      const needed = versions / LIST_KEYS_PER_SEC;
      const timeout = cj.timeoutSeconds ?? 120;
      const gb = bucketGb(b);
      if (needed > timeout) {
        const scanned = Math.round(timeout * LIST_KEYS_PER_SEC);
        return {
          ok: false,
          durationSec: timeout,
          log: [
            `quota-monitor: ListObjectVersions s3://${bucketName} (counting current and noncurrent bytes)`,
            `page 1..${Math.ceil(scanned / 1000)}: ${scanned.toLocaleString('en-US')} versions so far`,
            `ERROR RequestTimeout: list did not finish within activeDeadlineSeconds=${timeout} (about ${versions.toLocaleString('en-US')} versions, ${Math.round(needed)}s needed)`,
            'job failed: BackoffLimitExceeded',
          ],
        };
      }
      return {
        ok: true,
        durationSec: Math.max(1, needed),
        log: [
          `quota-monitor: ListObjectVersions s3://${bucketName}: ${versions.toLocaleString('en-US')} versions in ${needed.toFixed(1)}s`,
          `current ${gb.current.toFixed(1)} GB, noncurrent ${gb.noncurrent.toFixed(1)} GB, total ${(gb.current + gb.noncurrent).toFixed(1)} GB`,
          'quota OK (alert threshold 2 TB)',
        ],
      };
    }
    case 'webhook-digest': {
      let url = cj.webhookUrl;
      let source = 'plaintext value in values.yaml';
      if (cj.webhookSecretRef) {
        const sec = c.secrets[cj.webhookSecretRef.name];
        url = sec?.data[cj.webhookSecretRef.key];
        source = `secret ${cj.webhookSecretRef.name}/${cj.webhookSecretRef.key}`;
        if (!url) {
          return {
            ok: false,
            durationSec: 1,
            log: [
              `Error: couldn't find key ${cj.webhookSecretRef.key} in Secret ${c.workloads['notify-svc'].namespace}/${cj.webhookSecretRef.name}`,
              'CreateContainerConfigError',
            ],
          };
        }
      }
      if (!url)
        return {
          ok: false,
          durationSec: 1,
          log: ['error: no webhook configured (set webhookSecretRef)'],
        };
      const shown = cj.webhookSecretRef ? '<redacted, from Secret>' : url;
      return {
        ok: true,
        durationSec: 3,
        log: [`digest: 214 notifications summarized`, `POST ${shown} → 200 (url from ${source})`],
      };
    }
  }
}

/** Runs one CronJob now and records the run. */
export function runCronJob(
  w: World,
  env: EnvId,
  name: string,
  manual = false,
): CronJob | undefined {
  const cj = w.clusters[env].cronJobs[name];
  if (!cj) return undefined;
  const id = (cj.runs[cj.runs.length - 1]?.id ?? 0) + 1;
  const r = runTask(w, env, cj, id);
  cj.runs.push({
    id,
    tick: w.tick,
    status: r.ok ? 'Succeeded' : 'Failed',
    durationSec: r.durationSec,
    log: r.log,
  });
  if (cj.runs.length > RUNS_KEPT) cj.runs.splice(0, cj.runs.length - RUNS_KEPT);
  if (!manual) cj.lastScheduleTick = w.tick;
  pushEvent(w, {
    level: r.ok ? 'info' : 'warn',
    source: 'kube',
    env,
    reason: r.ok ? 'Completed' : 'BackoffLimitExceeded',
    object: `job/${name}-${id}`,
    message: r.ok
      ? `Job ${name}-${id} completed`
      : `Job ${name}-${id} failed: ${r.log[r.log.length - 2] ?? r.log[0] ?? ''}`,
  });
  return cj;
}

/** Applies lifecycle rules (simulated as running every tick instead of daily). */
export function applyLifecycle(w: World): void {
  for (const [name, b] of Object.entries(w.data.s3)) {
    const lc = b.lifecycle;
    if (!lc) continue;
    let expired = 0;
    if (lc.noncurrentDays !== null) {
      const limit = lc.noncurrentDays * JOB_DAY_TICKS;
      for (const versions of Object.values(b.objects)) {
        for (let i = versions.length - 1; i >= 1; i--) {
          const v = versions[i];
          const newer = versions[i - 1];
          if (v && newer && !v.isDeleteMarker && w.tick - newer.tick > limit) {
            versions.splice(i, 1);
            expired++;
          }
        }
      }
      // Archived history is months old, so a rule of up to a year expires all of it.
      if (b.archive.noncurrentVersions > 0 && lc.noncurrentDays <= 365) {
        expired += b.archive.noncurrentVersions;
        b.archive.noncurrentVersions = 0;
        b.archive.noncurrentGb = 0;
      }
    }
    if (lc.expiredObjectDeleteMarker) {
      for (const [key, versions] of Object.entries(b.objects)) {
        if (versions.length === 1 && versions[0]?.isDeleteMarker) delete b.objects[key];
      }
      if (b.archive.noncurrentVersions === 0) b.archive.deleteMarkers = 0;
    }
    if (expired > 0) {
      pushEvent(w, {
        level: 'info',
        source: 'data',
        reason: 'LifecycleExpiration',
        message: `s3://${name}: lifecycle expired ${expired.toLocaleString('en-US')} noncurrent version(s)`,
      });
    }
  }
}

export function cronJobsStage(w: World): void {
  for (const env of Object.keys(w.clusters) as EnvId[]) {
    for (const cj of Object.values(w.clusters[env].cronJobs)) {
      if (cj.suspend) continue;
      const period = schedulePeriodTicks(cj.schedule);
      if (cj.lastScheduleTick === null || w.tick - cj.lastScheduleTick >= period)
        runCronJob(w, env, cj.name);
    }
  }
  applyLifecycle(w);
}

// ------------------------------------------------------------------ GitOps (platform-jobs app)

export function liveJobs(c: Cluster): JobsValues {
  const cronJobs: Record<string, JobSpec> = {};
  for (const cj of Object.values(c.cronJobs)) {
    cronJobs[cj.name] = {
      schedule: cj.schedule,
      task: cj.task,
      suspend: cj.suspend,
      ...(cj.bucket !== undefined ? { bucket: cj.bucket } : {}),
      ...(cj.keepDays !== undefined ? { keepDays: cj.keepDays } : {}),
      ...(cj.timeoutSeconds !== undefined ? { timeoutSeconds: cj.timeoutSeconds } : {}),
      ...(cj.webhookUrl !== undefined ? { webhookUrl: cj.webhookUrl } : {}),
      ...(cj.webhookSecretRef ? { webhookSecretRef: { ...cj.webhookSecretRef } } : {}),
    };
  }
  return { cronJobs };
}

function specKey(s: JobSpec | undefined): string {
  if (!s) return 'absent';
  const {
    schedule,
    task,
    suspend,
    bucket,
    keepDays,
    timeoutSeconds,
    webhookUrl,
    webhookSecretRef,
  } = s;
  return JSON.stringify({
    schedule,
    task,
    suspend: !!suspend,
    bucket,
    keepDays,
    timeoutSeconds,
    webhookUrl,
    webhookSecretRef,
  });
}

export function jobsDrift(
  desired: JobsValues,
  live: JobsValues,
): { field: string; desired: string; live: string }[] {
  const names = [
    ...new Set([...Object.keys(desired.cronJobs), ...Object.keys(live.cronJobs)]),
  ].sort();
  return names
    .filter((n) => specKey(desired.cronJobs[n]) !== specKey(live.cronJobs[n]))
    .map((n) => ({
      field: `cronJobs.${n}`,
      desired: desired.cronJobs[n] ? 'spec in git' : 'absent',
      live: live.cronJobs[n] ? 'spec in cluster' : 'absent',
    }));
}

export function applyJobs(c: Cluster, v: JobsValues, tick: number): void {
  for (const name of Object.keys(c.cronJobs)) if (!v.cronJobs[name]) delete c.cronJobs[name];
  for (const [name, spec] of Object.entries(v.cronJobs)) {
    const prev = c.cronJobs[name];
    c.cronJobs[name] = {
      name,
      namespace: 'pulsegrid',
      schedule: spec.schedule,
      task: spec.task,
      suspend: spec.suspend ?? false,
      ...(spec.bucket !== undefined ? { bucket: spec.bucket } : {}),
      ...(spec.keepDays !== undefined ? { keepDays: spec.keepDays } : {}),
      ...(spec.timeoutSeconds !== undefined ? { timeoutSeconds: spec.timeoutSeconds } : {}),
      ...(spec.webhookUrl !== undefined ? { webhookUrl: spec.webhookUrl } : {}),
      ...(spec.webhookSecretRef ? { webhookSecretRef: { ...spec.webhookSecretRef } } : {}),
      lastScheduleTick: prev?.lastScheduleTick ?? null,
      runs: prev?.runs ?? [],
      createdTick: prev?.createdTick ?? tick,
    };
  }
}

/** Degraded when any CronJob's latest run failed. */
export function jobsHealth(c: Cluster): 'Healthy' | 'Degraded' {
  return Object.values(c.cronJobs).some((cj) => cj.runs[cj.runs.length - 1]?.status === 'Failed')
    ? 'Degraded'
    : 'Healthy';
}

export function lastRun(cj: CronJob) {
  return cj.runs[cj.runs.length - 1];
}
