/** Metrics stage: turns World state into the snapshot Grafana and the map read. */
import { ENVS } from '../../data/network';
import type { TickContext } from '../engine/context';
import { TRAEFIK_RPS_PER_REPLICA } from '../world/baseline';
import { WORKLOAD_NAMES } from '../world/schema';
import { servingTag } from '../world/selectors';
import type { EnvId, MetricSnapshot, Workload, WorkloadName, World } from '../world/types';
import { canReach, servingPods } from '../controllers/kube';
import { advanceTables, dbLatencyMs, deadRatio, QUERIES_PER_REQUEST } from './data';
import { computeEdge } from './edge';
import { bucketGb } from '../controllers/jobs';
import { OBS_VM, ufwAllows } from '../world/opsConfig';
import {
  advanceSeries,
  effectiveRetentionDays,
  MAX_SERIES,
  OTLP_PORT,
  samplingDistortion,
  sloQuerySec,
  tsdbSizeGb,
} from './obs';
import { originP99Ms, s3FetchMs, timeoutFraction, traefikLatencyMs } from './origin';
import { budgetConsumedPerTick, burnRate } from './slo';

/** Share of serving pods whose credential an external provider rejects (stale Secret values). */
export function credentialFailShare(w: World, env: EnvId, wl: Workload): number {
  const checks = Object.values(w.external).filter(
    (x) =>
      x.env === env && wl.secretRefs.some((r) => r.secretName === x.secretName && r.key === x.key),
  );
  if (checks.length === 0) return 0;
  const pods = servingPods(wl);
  if (pods.length === 0) return 0;
  const bad = pods.filter((p) =>
    checks.some((x) => p.secretValues[`${x.secretName}/${x.key}`] !== x.accepts),
  ).length;
  return bad / pods.length;
}

/** Environments whose nodes cannot reach the Obs-VM collector on the OTLP port. */
export function blockedExportEnvs(w: World): EnvId[] {
  const vm = w.vms[OBS_VM];
  if (!vm) return [];
  return ENVS.filter(
    (env) => !w.clusters[env].nodes.some((n) => ufwAllows(vm.ufw, OTLP_PORT, n.ip)),
  );
}

/** GiB of block storage nobody uses: unmounted PVCs, Released PVs, and unattached volumes. */
export function orphanGi(w: World): number {
  let gi = 0;
  for (const c of Object.values(w.clusters)) {
    for (const pvc of c.pvcs) if (pvc.usedBy === null) gi += pvc.capacityGi;
    for (const pv of c.pvs) if (pv.status === 'Released') gi += pv.capacityGi;
  }
  for (const v of Object.values(w.volumes))
    if (v.state === 'available' && v.pv === null) gi += v.sizeGi;
  return gi;
}

/** Background work in non-prod is a fraction of prod. */
const BACKGROUND_SCALE: Record<EnvId, number> = { dev: 0.05, stage: 0.25, prod: 1 };

export function emptyMetrics(tick = 0): MetricSnapshot {
  const env = {
    originRps: 0,
    traefikReady: 0,
    traefikUtil: 0,
    traefikCpuM: 0,
    p99Ms: 0,
    rate5xxPct: 0,
    rate504Pct: 0,
    s3FetchMs: 0,
  };
  const svc = {
    rps: 0,
    cpuM: 0,
    memMi: 0,
    throttlePct: 0,
    errorRate: 0,
    readyPods: 0,
    pods: 0,
    oomKills: 0,
  };
  const services = () =>
    Object.fromEntries(
      WORKLOAD_NAMES.map((n) => [n, { ...svc }]),
    ) as MetricSnapshot['services']['prod'];
  return {
    tick,
    edge: {
      edgeRps: 0,
      cacheableRps: 0,
      hitPct: 0,
      botRps: 0,
      wafBlockedRps: 0,
      wafFalsePositiveRps: 0,
      retryRps: 0,
      rate504Pct: 0,
      rate5xxPct: 0,
    },
    env: { dev: { ...env }, stage: { ...env }, prod: { ...env } },
    services: { dev: services(), stage: services(), prod: services() },
    slo: {
      target: 0.999,
      errorRatePct: 0,
      burnRate: 0,
      budgetRemainingPct: 100,
      reportedBudgetPct: 100,
    },
    data: { dbLatencyMs: 0, maxDeadRatio: 0, pgConnections: 0 },
    obs: {
      series: 0,
      retentionDays: 0,
      tsdbSizeGb: 0,
      obsMemPct: 0,
      sloQuerySec: 0,
      blockedExportEnvs: [],
    },
    storage: { backupsGb: 0, noncurrentGb: 0, orphanGi: 0 },
    egressErrorRps: 0,
  };
}

/** Requests per second each workload receives, given what reaches the env's origin. */
export function workloadRps(
  env: EnvId,
  wl: Workload,
  dynamicOriginRps: number,
  imgOriginRps: number,
  originRps: number,
): number {
  if (wl.name === 'traefik') return originRps;
  if (wl.name === 'img-proxy') return imgOriginRps;
  return (
    dynamicOriginRps * wl.profile.trafficShare + wl.profile.backgroundRps * BACKGROUND_SCALE[env]
  );
}

/** Error rate per workload, including dependency failures (one level of propagation per hop). */
export function serviceErrorRates(w: World, env: EnvId): Record<WorkloadName, number> {
  const c = w.clusters[env];
  const memo = new Map<WorkloadName, number>();
  const visiting = new Set<WorkloadName>();
  const rate = (name: WorkloadName): number => {
    const cached = memo.get(name);
    if (cached !== undefined) return cached;
    if (visiting.has(name)) return 0;
    visiting.add(name);
    const wl = c.workloads[name];
    let e: number;
    const serving = servingPods(wl).length;
    if (wl.replicas > 0 && serving === 0) {
      e = 1;
    } else {
      e = wl.profile.tagErrorRates[servingTag(wl)] ?? wl.profile.baseErrorRate;
      const restartingShare =
        wl.pods.length > 0
          ? wl.pods.filter((p) => p.restarts > 0 && !p.ready).length / wl.pods.length
          : 0;
      e += restartingShare * 0.05;
      for (const dep of wl.dependsOn) {
        const reachable =
          canReach(c, name, dep.service, dep.port) &&
          servingPods(c.workloads[dep.service]).length > 0;
        e += dep.share * (reachable ? rate(dep.service) : 1);
      }
      e += credentialFailShare(w, env, wl);
      if (wl.profile.needsEgress && !w.network.natAttached && env !== 'dev') e = 1;
    }
    visiting.delete(name);
    const out = Math.min(1, Math.max(0, e));
    memo.set(name, out);
    return out;
  };
  return Object.fromEntries(WORKLOAD_NAMES.map((n) => [n, rate(n)])) as Record<
    WorkloadName,
    number
  >;
}

export function metricsStage(w: World, ctx: TickContext): void {
  const { rng } = ctx;
  const m = emptyMetrics(w.tick);

  // Data and observability first: their outputs feed request latency.
  advanceTables(w);
  const maxDead = Math.max(0, ...w.data.postgres.tables.map(deadRatio));
  const dbMs = rng.jitter(dbLatencyMs(maxDead), 0.03);
  advanceSeries(w.obs.prometheus);
  const prom = w.obs.prometheus;
  m.data = {
    dbLatencyMs: dbMs,
    maxDeadRatio: maxDead,
    pgConnections: Math.round(30 + rng.next() * 6),
  };
  m.obs = {
    series: prom.series,
    retentionDays: effectiveRetentionDays(prom),
    tsdbSizeGb: tsdbSizeGb(prom),
    obsMemPct: 35 + (Math.min(prom.series, MAX_SERIES) / MAX_SERIES) * 55,
    sloQuerySec: sloQuerySec(prom.series),
    blockedExportEnvs: blockedExportEnvs(w),
  };
  const backups = bucketGb(w.data.s3['pulsegrid-backups']);
  m.storage = {
    backupsGb: backups.current + backups.noncurrent,
    noncurrentGb: backups.noncurrent,
    orphanGi: orphanGi(w),
  };

  const edge = computeEdge(w.edge, w.traffic);
  m.edge = {
    edgeRps: edge.edgeRps,
    cacheableRps: edge.cacheableRps,
    hitPct: Math.min(100, rng.jitter(edge.hitPct, 0.01)),
    botRps: edge.botRps,
    wafBlockedRps: edge.wafBlockedRps,
    wafFalsePositiveRps: edge.wafFalsePositiveRps,
    retryRps: edge.retryRps,
    rate504Pct: 0,
    rate5xxPct: 0,
  };

  let egressErrorRps = 0;
  let prodErrors = 0;

  for (const env of ENVS) {
    const c = w.clusters[env];
    const dynamicOrigin = env === 'prod' ? edge.dynamicOriginRps : c.dynamicRps;
    const imgOrigin = env === 'prod' ? edge.imgOriginRps : c.dynamicRps * 0.3;
    const originRps = dynamicOrigin + imgOrigin;
    const errors = serviceErrorRates(w, env);

    const traefik = c.workloads.traefik;
    const traefikReady = servingPods(traefik).length;
    const capacity = traefikReady * TRAEFIK_RPS_PER_REPLICA;
    const rho = capacity > 0 ? originRps / capacity : Number.POSITIVE_INFINITY;

    let appMs = 0;
    for (const name of WORKLOAD_NAMES) {
      const wl = c.workloads[name];
      const rps = workloadRps(env, wl, dynamicOrigin, imgOrigin, originRps);
      const throttle = ctx.throttle.get(`${env}/${name}`) ?? 0;
      const pods = wl.pods;
      m.services[env][name] = {
        rps,
        cpuM: pods.reduce((s, p) => s + p.cpuM, 0),
        memMi: pods.reduce((s, p) => s + p.memMi, 0),
        throttlePct: throttle * 100,
        errorRate: errors[name],
        readyPods: servingPods(wl).length,
        pods: pods.length,
        oomKills: ctx.oomKills.get(`${env}/${name}`) ?? 0,
      };
      if (wl.profile.needsEgress && !w.network.natAttached && env !== 'dev') egressErrorRps += rps;
      if (wl.profile.trafficShare > 0 && rps > 0) {
        const svcMs =
          wl.profile.appLatencyMs * (1 + 2 * throttle) +
          (name === 'pulse-api' ? dbMs * QUERIES_PER_REQUEST : 0);
        appMs = Math.max(appMs, svcMs);
      }
    }

    const imgThrottle = ctx.throttle.get(`${env}/img-proxy`) ?? 0;
    const s3Ms = s3FetchMs(imgOrigin);
    const imgMs = s3Ms + c.workloads['img-proxy'].profile.appLatencyMs * (1 + 2 * imgThrottle);
    // Capacity already reflects Traefik's CPU limit, so throttling is not counted twice.
    const tMs = capacity > 0 ? traefikLatencyMs(rho) : 0;
    const timeoutSec = w.edge.originTimeoutSec;

    let p99: number;
    let t504: number;
    let errs: number;
    if (capacity === 0) {
      p99 = timeoutSec * 1000;
      t504 = 0;
      errs = originRps;
    } else {
      p99 = rng.jitter(
        originP99Ms({
          traefikMs: tMs,
          appMs,
          rho,
          imgShare: originRps > 0 ? imgOrigin / originRps : 0,
          imgMs,
        }),
        0.03,
      );
      t504 = originRps * timeoutFraction(p99, timeoutSec);
      const dynErr = WORKLOAD_NAMES.reduce(
        (s, n) => s + dynamicOrigin * c.workloads[n].profile.trafficShare * errors[n],
        0,
      );
      errs = dynErr + imgOrigin * errors['img-proxy'];
    }
    const total = env === 'prod' ? edge.edgeRps : originRps;
    const pct = (x: number) => (total > 0 ? (x / total) * 100 : 0);
    m.env[env] = {
      originRps,
      traefikReady,
      traefikUtil: capacity > 0 ? Math.min(rho, 9.99) : 0,
      traefikCpuM: traefik.pods.reduce((s, p) => s + p.cpuM, 0),
      p99Ms: p99,
      rate5xxPct: Math.min(100, pct(errs + t504)),
      rate504Pct: Math.min(100, pct(t504)),
      s3FetchMs: s3Ms,
    };
    if (env === 'prod') {
      m.edge.rate504Pct = m.env.prod.rate504Pct;
      m.edge.rate5xxPct = m.env.prod.rate5xxPct;
      prodErrors = errs + t504 + edge.wafFalsePositiveRps;
    }
  }
  m.egressErrorRps = egressErrorRps;

  const errorRate = edge.edgeRps > 0 ? Math.min(1, prodErrors / edge.edgeRps) : 0;
  w.slo.budgetConsumed = Math.min(
    1.5,
    w.slo.budgetConsumed + budgetConsumedPerTick(errorRate, w.slo.target),
  );
  m.slo = {
    target: w.slo.target,
    errorRatePct: errorRate * 100,
    burnRate: burnRate(errorRate, w.slo.target),
    budgetRemainingPct: Math.max(-50, (1 - w.slo.budgetConsumed) * 100),
    reportedBudgetPct: Math.max(
      -200,
      Math.min(
        100,
        (1 -
          w.slo.budgetConsumed * samplingDistortion(w.obs.samplingBaseline, w.obs.otel.keepPct)) *
          100,
      ),
    ),
  };
  w.metrics = m;
}
