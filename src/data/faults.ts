/**
 * The six Chaos Sandbox faults (requirements Appendix G, design.md §9). Each fault owns a set
 * of fields: inject() sets them to the broken state and revert() restores the baseline, so
 * faults stack without interfering. GitOps-managed state is changed with a commit, because
 * ArgoCD selfHeal would revert a direct change on the next tick.
 */
import { baselineValues } from '../sim/world/baseline';
import { fileAt } from '../sim/world/git';
import { systemCommit } from '../sim/world/gitOps';
import type { World } from '../sim/world/types';
import { renderValues, valuesPath, type AppValues } from '../sim/world/values';
import type { FaultDef } from '../types/content';

function commitValues(
  w: World,
  name: 'traefik' | 'media-worker',
  env: 'prod' | 'stage',
  v: AppValues,
  message: string,
): void {
  const path = valuesPath(name, env);
  const text = renderValues(name, env, v);
  if (fileAt(w.git, w.git.remoteHead, path) !== text) systemCommit(w, { [path]: text }, message);
}

export const FAULTS: FaultDef<World>[] = [
  {
    id: 'cache-key-explosion',
    label: 'Cache key explosion',
    pillar: 'edge',
    mechanism:
      'The CDN stores one object per cache key. Keying on every query string and honoring Vary: User-Agent turns one image into thousands of variants, so almost every request misses and goes to the origin.',
    affects: {
      nodes: ['cdn-waf', 'traefik', 's3'],
      metrics: ['cdnHitPct', 'originRps', 'originP99Ms'],
    },
    inject(w) {
      w.edge.cacheKeyQuery = 'all';
      w.edge.varyHandling = 'honor-all';
      w.edge.imgproxyRule.normalizeKey = false;
    },
    revert(w) {
      w.edge.cacheKeyQuery = 'allowlist';
      w.edge.varyHandling = 'normalize';
      w.edge.imgproxyRule.normalizeKey = true;
    },
  },
  {
    id: 'nat-gateway-detached',
    label: 'Private NAT gateway detached',
    pillar: 'edge',
    mechanism:
      'Pods in private subnets have no public IP. Their only route to the internet is the NAT gateway. Without it, outbound calls (email and push providers, remote media URLs) fail, while inbound traffic through the load balancer still works.',
    affects: { nodes: ['cluster-prod', 'cluster-stage'], metrics: ['egressErrors'] },
    inject(w) {
      w.network.natAttached = false;
    },
    revert(w) {
      w.network.natAttached = true;
    },
  },
  {
    id: 'traefik-single-replica',
    label: 'Traefik scaled to 1 replica',
    pillar: 'k8s',
    mechanism:
      'Every L7 request passes through Traefik. With one replica, all routing queues on one pod at its CPU limit. Queueing delay grows sharply as utilization nears 100%, so p99 latency and timeouts climb.',
    affects: {
      nodes: ['traefik', 'cluster-prod'],
      metrics: ['originP99Ms', 'rate5xxPct', 'rate504Pct'],
    },
    inject(w) {
      const v = baselineValues('traefik', 'prod');
      commitValues(
        w,
        'traefik',
        'prod',
        { ...v, replicaCount: 1 },
        'chore(traefik): scale prod ingress to 1 replica to save cost',
      );
    },
    revert(w) {
      commitValues(
        w,
        'traefik',
        'prod',
        baselineValues('traefik', 'prod'),
        'revert(traefik): restore prod ingress to 3 replicas',
      );
    },
  },
  {
    id: 'stage-mem-overcommit',
    label: 'Stage memory overcommit',
    pillar: 'k8s',
    mechanism:
      'The scheduler places pods by memory requests, not limits. Low requests with high limits let more pods land on a node than its memory can hold. When real usage exceeds the node, the kernel OOM-kills containers.',
    affects: { nodes: ['cluster-stage'], metrics: ['memUsageMi', 'rate5xxPct'] },
    inject(w) {
      const v = baselineValues('media-worker', 'stage');
      commitValues(
        w,
        'media-worker',
        'stage',
        { ...v, replicaCount: 4, resources: { ...v.resources, memReqMi: 256, memLimMi: 2048 } },
        'perf(media-worker): 4 replicas in stage, lower requests so they fit',
      );
    },
    revert(w) {
      commitValues(
        w,
        'media-worker',
        'stage',
        baselineValues('media-worker', 'stage'),
        'revert(media-worker): restore stage sizing',
      );
    },
  },
  {
    id: 'postgres-autovacuum-off',
    label: 'Postgres autovacuum disabled',
    pillar: 'data',
    mechanism:
      'Postgres MVCC never updates a row in place. It writes a new version and leaves the old one as a dead tuple. Autovacuum reclaims them. Without it, tables bloat and every scan reads more pages, so query latency rises over time.',
    affects: { nodes: ['postgres', 'cluster-prod'], metrics: ['dbLatencyMs', 'originP99Ms'] },
    inject(w) {
      w.data.postgres.autovacuum = false;
    },
    revert(w) {
      w.data.postgres.autovacuum = true;
    },
  },
  {
    id: 'prometheus-cardinality',
    label: 'Prometheus cardinality explosion',
    pillar: 'obs',
    mechanism:
      'Every unique label combination is a separate time series. A label with unbounded values (user IDs, request IDs) multiplies series. With a size cap, the TSDB deletes old blocks early, so effective retention drops below the time cap.',
    affects: { nodes: ['prometheus', 'grafana'], metrics: ['tsdbSeries', 'retentionDays'] },
    inject(w) {
      w.obs.prometheus.cardinalityLeak = true;
    },
    revert(w) {
      w.obs.prometheus.cardinalityLeak = false;
    },
  },
];
