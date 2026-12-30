/** Read-only views over the World (design.md §6, §8.4). */
import { liveValues, type DriftItem } from '../controllers/apply';
import { desiredOf, driftOf } from '../controllers/appSource';
import { canReach, readyPods, servingPods } from '../controllers/kube';
import type { MapNodeId } from '../../types/content';
import { fileAt } from './git';
import type { ArgoApp, EnvId, Health, Workload, WorkloadName, World } from './types';
import { parseValues, type AppValues, type ParseResult } from './values';

export { canReach };

export function desiredFor(
  w: World,
  appName: string,
  revision: string = w.git.remoteHead,
): ParseResult {
  const app = w.argo.apps[appName];
  if (!app) return { ok: false, error: `application '${appName}' not found` };
  const text = fileAt(w.git, revision, app.path);
  if (text === undefined)
    return { ok: false, error: `path ${app.path} does not exist at ${revision}` };
  return parseValues(text);
}

export function liveFor(w: World, appName: string): AppValues | undefined {
  const app = w.argo.apps[appName];
  if (!app?.workload) return undefined;
  return liveValues(w.clusters[app.env], app.workload);
}

/** Fields where live state differs from git, for any app kind. */
export function drift(w: World, appName: string): DriftItem[] {
  const app = w.argo.apps[appName];
  if (!app) return [];
  return driftOf(w, app, desiredOf(w, app));
}

export function appsForEnv(w: World, env: EnvId): ArgoApp[] {
  return Object.values(w.argo.apps).filter((a) => a.env === env);
}

export function workloadOf(w: World, env: EnvId, name: WorkloadName): Workload {
  return w.clusters[env].workloads[name];
}

/** Image tag actually serving traffic (active ReplicaSet for Rollouts). */
export function servingTag(wl: Workload): string {
  if (wl.kind === 'Rollout' && wl.rollout) {
    return wl.replicaSets.find((r) => r.hash === wl.rollout?.activeRs)?.tag ?? wl.tag;
  }
  const counts = new Map<string, number>();
  for (const p of readyPods(wl)) counts.set(p.tag, (counts.get(p.tag) ?? 0) + 1);
  let best = wl.tag;
  let max = -1;
  for (const [tag, n] of counts) if (n > max) [best, max] = [tag, n];
  return best;
}

export interface NodeStatus {
  health: Health;
  reason: string;
  metrics: [string, string][];
}

const pct = (v: number, d = 1) => `${v.toFixed(d)}%`;
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);

function clusterStatus(w: World, env: EnvId): NodeStatus {
  const c = w.clusters[env];
  const wls = Object.values(c.workloads);
  const desired = wls.reduce((s, wl) => s + wl.replicas, 0);
  const ready = wls.reduce((s, wl) => s + servingPods(wl).length, 0);
  const pending = wls.reduce((s, wl) => s + wl.pods.filter((p) => !p.node).length, 0);
  const crash = wls.reduce(
    (s, wl) => s + wl.pods.filter((p) => p.phase === 'CrashLoopBackOff').length,
    0,
  );
  const em = w.metrics.env[env];
  let health: Health = 'healthy';
  let reason = 'All workloads ready';
  if (ready < desired || pending > 0 || crash > 0 || em.rate5xxPct > 1) {
    health = 'degraded';
    reason =
      pending > 0
        ? `${pending} pod(s) Pending`
        : crash > 0
          ? `${crash} pod(s) crash-looping`
          : ready < desired
            ? `${desired - ready} pod(s) not ready`
            : `5xx at ${pct(em.rate5xxPct)}`;
  }
  if (em.rate5xxPct > 20 || (desired > 0 && ready === 0)) health = 'down';
  return {
    health,
    reason,
    metrics: [
      ['Pods ready', `${ready}/${desired}`],
      ['5xx', pct(em.rate5xxPct, 2)],
      ['CNI', c.cni],
    ],
  };
}

/** Health per architecture map node, with a reason and key metrics for the popover. */
export function nodeHealth(w: World): Record<MapNodeId, NodeStatus> {
  const m = w.metrics;
  const prod = m.env.prod;
  const ok = (metrics: [string, string][], reason = 'Healthy'): NodeStatus => ({
    health: 'healthy',
    reason,
    metrics,
  });
  const pg = w.data.postgres;
  const argoBad = Object.values(w.argo.apps).filter(
    (a) => a.health === 'Degraded' || a.sync === 'OutOfSync' || a.sync === 'Unknown',
  );

  const cdn: NodeStatus = {
    health:
      m.edge.rate504Pct > 5
        ? 'down'
        : m.edge.hitPct < 60 || m.edge.wafFalsePositiveRps > 1
          ? 'degraded'
          : 'healthy',
    reason:
      w.edge.dnsMode === 'dns-only'
        ? 'DNS-only: CDN and WAF are bypassed'
        : m.edge.hitPct < 60
          ? `Cache hit only ${pct(m.edge.hitPct)}`
          : m.edge.wafFalsePositiveRps > 1
            ? 'WAF blocking legitimate requests'
            : 'Serving from cache',
    metrics: [
      ['Cache hit', pct(m.edge.hitPct)],
      ['Edge RPS', String(Math.round(m.edge.edgeRps))],
      ['504', pct(m.edge.rate504Pct, 2)],
      ['WAF blocks', `${Math.round(m.edge.wafBlockedRps)}/s`],
    ],
  };
  if (w.edge.dnsMode === 'dns-only' && cdn.health === 'healthy') cdn.health = 'degraded';

  const traefik: NodeStatus = {
    health:
      prod.traefikReady === 0
        ? 'down'
        : prod.traefikUtil > 0.8 || prod.p99Ms > 2000
          ? 'degraded'
          : 'healthy',
    reason:
      prod.traefikReady === 0
        ? 'No ready Traefik pods'
        : prod.traefikUtil > 0.8
          ? `Utilization ${pct(prod.traefikUtil * 100, 0)}`
          : 'Routing normally',
    metrics: [
      ['Ready replicas', String(prod.traefikReady)],
      ['Utilization', pct(prod.traefikUtil * 100, 0)],
      ['Origin p99', ms(prod.p99Ms)],
      ['Origin RPS', String(Math.round(prod.originRps))],
    ],
  };

  const deadPct = m.data.maxDeadRatio * 100;
  const prom = w.obs.prometheus;
  const retentionShort = m.obs.retentionDays < prom.timeCapDays - 0.5;

  return {
    users: ok([['Edge RPS', String(Math.round(m.edge.edgeRps))]], 'Users sending traffic'),
    dns: ok(
      [['Mode', w.edge.dnsMode]],
      w.edge.dnsMode === 'proxied' ? 'Records point at the CDN' : 'Records point at the L4 LB',
    ),
    'cdn-waf': cdn,
    'l4-lb': ok([['Backend', 'Traefik']], 'TCP pass-through'),
    traefik,
    'cluster-dev': clusterStatus(w, 'dev'),
    argocd: {
      health: argoBad.some((a) => a.health === 'Degraded')
        ? 'degraded'
        : argoBad.length > 0
          ? 'degraded'
          : 'healthy',
      reason:
        argoBad.length > 0
          ? `${argoBad.length} app(s) need attention`
          : 'All apps Synced and Healthy',
      metrics: [
        ['Apps', String(Object.keys(w.argo.apps).length)],
        ['Not synced/healthy', String(argoBad.length)],
      ],
    },
    'cluster-stage': clusterStatus(w, 'stage'),
    'cluster-prod': clusterStatus(w, 'prod'),
    'bastion-teleport': ok(
      [['Session', w.session.tshLoggedIn ? 'logged in' : 'no certificate']],
      'Issuing short-lived certificates',
    ),
    postgres: {
      health: deadPct > 30 ? 'degraded' : 'healthy',
      reason: pg.autovacuum ? (deadPct > 30 ? 'Table bloat' : 'Healthy') : 'Autovacuum disabled',
      metrics: [
        ['Query latency', ms(m.data.dbLatencyMs)],
        ['Max dead tuples', pct(deadPct)],
        ['Autovacuum', pg.autovacuum ? 'on' : 'off'],
      ],
    },
    redis: ok([['Max memory', `${w.data.redis.maxMemMb} MB`]]),
    clickhouse: ok([['Inserts', `${Math.round(m.services.prod['events-olap'].rps)}/s`]]),
    opensearch: {
      health: w.data.opensearch.nodes < w.data.opensearch.replicas + 1 ? 'degraded' : 'healthy',
      reason:
        w.data.opensearch.nodes < w.data.opensearch.replicas + 1
          ? 'Yellow: replica shards unassigned (single node)'
          : 'Green',
      metrics: [
        ['Nodes', String(w.data.opensearch.nodes)],
        [
          'Unassigned replicas',
          String(
            w.data.opensearch.primaryShards *
              w.data.opensearch.replicas *
              (w.data.opensearch.nodes < 2 ? 1 : 0),
          ),
        ],
      ],
    },
    s3: {
      health: prod.s3FetchMs > 1000 || m.storage.noncurrentGb > 500 ? 'degraded' : 'healthy',
      reason:
        prod.s3FetchMs > 1000
          ? 'Slow fetches under heavy origin load'
          : m.storage.noncurrentGb > 500
            ? `Backups: ${m.storage.noncurrentGb.toFixed(0)} GB of noncurrent versions`
            : 'Healthy',
      metrics: [
        ['Fetch p99', ms(prod.s3FetchMs)],
        ['Backups', `${m.storage.backupsGb.toFixed(0)} GB`],
      ],
    },
    otel: {
      health: m.obs.blockedExportEnvs.length > 0 ? 'degraded' : 'healthy',
      reason:
        m.obs.blockedExportEnvs.length > 0
          ? `No OTLP from ${m.obs.blockedExportEnvs.join(', ')} (Obs-VM firewall)`
          : 'Receiving OTLP',
      metrics: [
        ['Tail sampling', w.obs.otel.tailSampling ? `keep ${w.obs.otel.keepPct}%` : 'off'],
        ['sampling_baseline', String(w.obs.samplingBaseline)],
      ],
    },

    prometheus: {
      health: retentionShort ? 'degraded' : 'healthy',
      reason: retentionShort
        ? `Size cap hit: retention ${m.obs.retentionDays.toFixed(1)} d`
        : 'Healthy',
      metrics: [
        ['Series', Math.round(m.obs.series).toLocaleString('en-US')],
        ['Retention', `${m.obs.retentionDays.toFixed(1)} d`],
        ['TSDB size', `${m.obs.tsdbSizeGb.toFixed(1)} GB`],
      ],
    },
    loki: ok([['Ingest', 'normal']]),
    tempo: ok([['Traces', 'sampled']]),
    grafana: {
      health: m.obs.sloQuerySec >= 30 || m.slo.reportedBudgetPct < 0 ? 'degraded' : 'healthy',
      reason:
        m.obs.sloQuerySec >= 30
          ? '30-day SLO tile times out'
          : m.slo.reportedBudgetPct < 0
            ? 'SLO dashboard shows a negative budget'
            : 'Dashboards loading',
      metrics: [
        ['30d SLO query', `${m.obs.sloQuerySec.toFixed(0)} s`],
        ['Budget (dashboard)', pct(m.slo.reportedBudgetPct)],
      ],
    },
  };
}

/** True when `from` pods in `env` can reach `to` on `port`, and `to` has ready pods. */
export function serviceReachable(
  w: World,
  env: EnvId,
  from: WorkloadName,
  to: WorkloadName,
  port: number,
): boolean {
  const c = w.clusters[env];
  return canReach(c, from, to, port) && servingPods(c.workloads[to]).length > 0;
}
