/**
 * World model (design.md §6) defined as zod schemas. The TypeScript types in types.ts are
 * inferred from these, and the same schemas validate persisted and imported snapshots.
 */
import { z } from 'zod';
import { ENVS, S3_BUCKETS, SERVICES } from '../../data/network';
import { FAULT_IDS } from '../../types/content';

export const WORLD_VERSION = 1;

export const envSchema = z.enum(ENVS);
export const serviceSchema = z.enum(SERVICES);
export const WORKLOAD_NAMES = [...SERVICES, 'traefik'] as const;
export const workloadNameSchema = z.enum(WORKLOAD_NAMES);

/** An object schema with every key present (zod's enum-keyed records are Partial). */
function fullRecord<K extends string, T extends z.ZodTypeAny>(keys: readonly K[], value: T) {
  const shape = Object.fromEntries(keys.map((k) => [k, value])) as { [P in K]: T };
  return z.object(shape);
}

const int = z.number().int();
const num = z.number().finite();

export const resourcesSchema = z.object({
  cpuReqM: num.nonnegative(),
  cpuLimM: num.nonnegative(),
  memReqMi: num.nonnegative(),
  memLimMi: num.nonnegative(),
});

export const nodeSchema = z.object({
  name: z.string(),
  ip: z.string(),
  zone: z.string(),
  cpuAllocM: num,
  memAllocMi: num,
  createdTick: int,
});

export const terminationSchema = z.object({
  reason: z.enum(['OOMKilled', 'Error', 'Evicted']),
  exitCode: int,
  tick: int,
});

export const podSchema = z.object({
  name: z.string(),
  rsHash: z.string(),
  tag: z.string(),
  node: z.string().nullable(),
  ip: z.string().nullable(),
  phase: z.enum(['Pending', 'ContainerCreating', 'Running', 'CrashLoopBackOff']),
  ready: z.boolean(),
  readyAtTick: int,
  restarts: int.nonnegative(),
  lastTermination: terminationSchema.optional(),
  createdTick: int,
  /** Tick the current container started (resets on restart). */
  startedTick: int,
  cpuM: num,
  memMi: num,
  /** Secret values the container read at start (`secret/key` → value). Env vars never change later. */
  secretValues: z.record(z.string(), z.string()).default({}),
});

export const replicaSetSchema = z.object({
  hash: z.string(),
  tag: z.string(),
  resources: resourcesSchema,
  createdTick: int,
});

export const rolloutSchema = z.object({
  strategy: z.literal('blueGreen'),
  autoPromotionEnabled: z.boolean(),
  activeRs: z.string(),
  previewRs: z.string().optional(),
  /** Template hash the learner aborted. The controller will not retry it until `retry`. */
  abortedRs: z.string().optional(),
  phase: z.enum(['Healthy', 'Progressing', 'Paused', 'Degraded']),
  message: z.string(),
});

export const loadProfileSchema = z.object({
  /** Share of the env's dynamic (uncached) request rate this service serves. 0 for workers. */
  trafficShare: num,
  /** Fixed background rate for workers, per env. */
  backgroundRps: num,
  cpuBaseM: num,
  cpuMPerRps: num,
  memBaseMi: num,
  memMiPerRps: num,
  /** Amplitude of the periodic memory sawtooth as a fraction of base (GC, batch jobs). */
  memSpikeFrac: num,
  appLatencyMs: num,
  baseErrorRate: num,
  /** Error rate overrides per image tag (for example a buggy release). */
  tagErrorRates: z.record(z.string(), num),
  needsEgress: z.boolean(),
});

export const dependencySchema = z.object({
  service: workloadNameSchema,
  port: int,
  /** Fraction of this service's requests that need the dependency. */
  share: num,
});

export const workloadSchema = z.object({
  name: workloadNameSchema,
  kind: z.enum(['Deployment', 'Rollout', 'StatefulSet']),
  namespace: z.string(),
  image: z.string(),
  tag: z.string(),
  replicas: int.nonnegative(),
  resources: resourcesSchema,
  replicaSets: z.array(replicaSetSchema),
  /** Current template hash (Deployment) or desired template hash (Rollout). */
  currentRs: z.string(),
  pods: z.array(podSchema),
  rollout: rolloutSchema.optional(),
  profile: loadProfileSchema,
  dependsOn: z.array(dependencySchema),
  port: int,
  createdTick: int,
  /** Environment variables filled from Secrets when a container starts. */
  secretRefs: z
    .array(z.object({ env: z.string(), secretName: z.string(), key: z.string() }))
    .default([]),
});

export const peerSchema = z.object({
  app: workloadNameSchema.optional(),
  namespace: z.string().optional(),
});

export const networkPolicySchema = z.object({
  name: z.string(),
  namespace: z.string(),
  podSelector: z.object({ app: workloadNameSchema }),
  policyTypes: z.array(z.enum(['Ingress', 'Egress'])),
  ingress: z.array(z.object({ from: z.array(peerSchema), ports: z.array(int) })),
  createdTick: int,
});

export const pvcSchema = z.object({
  name: z.string(),
  namespace: z.string(),
  capacityGi: num,
  storageClass: z.string(),
  reclaimPolicy: z.enum(['Retain', 'Delete']),
  volume: z.string(),
  createdTick: int,
  /** Workload whose pods mount this claim, or null when nothing uses it. */
  usedBy: workloadNameSchema.nullable().default(null),
  status: z.enum(['Bound', 'Terminating']).default('Bound'),
});

export const pvSchema = z.object({
  name: z.string(),
  capacityGi: num,
  storageClass: z.string(),
  reclaimPolicy: z.enum(['Retain', 'Delete']),
  status: z.enum(['Bound', 'Released']),
  /** `namespace/name` of the claim. Kept on Released volumes so you can see where they came from. */
  claim: z.string(),
  createdTick: int,
});

export const jobRunSchema = z.object({
  id: int,
  tick: int,
  status: z.enum(['Succeeded', 'Failed']),
  durationSec: num,
  log: z.array(z.string()),
});

export const cronJobSchema = z.object({
  name: z.string(),
  namespace: z.string(),
  schedule: z.string(),
  task: z.enum(['pg-dump', 's3-retention', 's3-quota-scan', 'webhook-digest']),
  bucket: z.string().optional(),
  keepDays: int.optional(),
  timeoutSeconds: int.optional(),
  webhookUrl: z.string().optional(),
  webhookSecretRef: z.object({ name: z.string(), key: z.string() }).optional(),
  suspend: z.boolean(),
  lastScheduleTick: int.nullable(),
  /** Newest last, at most 5. */
  runs: z.array(jobRunSchema),
  createdTick: int,
});

export const secretSchema = z.object({
  data: z.record(z.string(), z.string()),
  rev: int,
  createdTick: int,
  updatedTick: int,
});

export const pdbSchema = z.object({
  name: z.string(),
  namespace: z.string(),
  app: workloadNameSchema,
  minAvailable: int,
  createdTick: int,
});

export const clusterSchema = z.object({
  env: envSchema,
  name: z.string(),
  flavor: z.enum(['k3s', 'managed']),
  cni: z.enum(['flannel', 'cilium', 'calico']),
  version: z.string(),
  nodes: z.array(nodeSchema),
  workloads: fullRecord(WORKLOAD_NAMES, workloadSchema),
  networkPolicies: z.array(networkPolicySchema),
  pvcs: z.array(pvcSchema),
  pvs: z.array(pvSchema).default([]),
  pdbs: z.array(pdbSchema),
  cronJobs: z.record(z.string(), cronJobSchema).default({}),
  secrets: z.record(z.string(), secretSchema).default({}),
  /** Small fixed rates for non-prod; prod traffic comes from world.traffic. */
  dynamicRps: num,
});

export const wafRuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  mode: z.enum(['off', 'log', 'block']),
  /** Fraction of matching legitimate requests the rule wrongly flags. */
  fpRate: num,
  /** Path globs the rule applies to. Empty means all paths. */
  paths: z.array(z.string()),
  pathExceptions: z.array(z.string()),
});

export const edgeSchema = z.object({
  dnsMode: z.enum(['dns-only', 'proxied']),
  cacheKeyQuery: z.enum(['all', 'allowlist', 'ignore']),
  varyHandling: z.enum(['honor-all', 'normalize', 'ignore-user-agent']),
  imgproxyRule: z.object({ enabled: z.boolean(), edgeTtlSec: int, normalizeKey: z.boolean() }),
  wafRules: z.array(wafRuleSchema),
  botManagement: z.boolean(),
  originTimeoutSec: num,
});

export const trafficSchema = z.object({
  /** Cacheable image requests per second at the edge (prod). */
  imgRps: num,
  /** Uncacheable API and page requests per second at the edge (prod). */
  dynamicRps: num,
  crawler: z.object({
    active: z.boolean(),
    rps: num,
    sourceIp: z.string(),
    userAgent: z.string(),
  }),
});

export const commitSchema = z.object({
  sha: z.string(),
  parent: z.string().nullable(),
  message: z.string(),
  author: z.string(),
  tick: int,
  /** Full new contents of each changed file. */
  changes: z.record(z.string(), z.string()),
});

export const gitSchema = z.object({
  commits: z.array(commitSchema),
  localHead: z.string(),
  remoteHead: z.string(),
  workingTree: z.record(z.string(), z.string()),
});

export const argoAppSchema = z.object({
  name: z.string(),
  env: envSchema,
  /** 'workload' apps own one Deployment or Rollout; 'jobs' apps own the env's CronJobs. */
  kind: z.enum(['workload', 'jobs']).default('workload'),
  workload: workloadNameSchema.optional(),
  path: z.string(),
  autoSync: z.boolean(),
  selfHeal: z.boolean(),
  sync: z.enum(['Synced', 'OutOfSync', 'Syncing', 'Unknown']),
  health: z.enum(['Healthy', 'Progressing', 'Degraded', 'Suspended', 'Missing']),
  syncedRevision: z.string(),
  operation: z.object({ revision: z.string(), startedTick: int }).optional(),
  history: z.array(z.object({ id: int, revision: z.string(), tick: int })),
  lastError: z.string().optional(),
});

export const s3VersionSchema = z.object({
  versionId: z.string(),
  size: int,
  tick: int,
  isDeleteMarker: z.boolean(),
});

export const bucketSchema = z.object({
  versioning: z.enum(['Enabled', 'Suspended', 'Disabled']),
  /** Newest version first. */
  objects: z.record(z.string(), z.array(s3VersionSchema)),
  /** Older history summarized as counts (too many objects to list one by one). */
  archive: z
    .object({ noncurrentVersions: int, noncurrentGb: num, deleteMarkers: int })
    .default({ noncurrentVersions: 0, noncurrentGb: 0, deleteMarkers: 0 }),
  lifecycle: z
    .object({ noncurrentDays: int.nullable(), expiredObjectDeleteMarker: z.boolean() })
    .nullable()
    .default(null),
});

export const tableSchema = z.object({
  name: z.string(),
  liveTup: int,
  deadTup: int,
  lastAutovacuumTick: int.nullable(),
});

export const indexSchema = z.object({
  name: z.string(),
  table: z.string(),
  scans: int,
  sizeMb: num,
  /** Share of the index that is dead entries. */
  bloatPct: num,
});

export const databaseSchema = z.object({
  autovacuum: z.boolean(),
  tables: z.array(tableSchema),
  indexes: z.array(indexSchema),
});

export const dataSchema = z.object({
  postgres: z.object({
    autovacuum: z.boolean(),
    tables: z.array(tableSchema),
    indexes: z.array(indexSchema).default([]),
    maxConnections: int,
  }),
  /** Non-prod databases reachable through Teleport (pg-dev, pg-stage). */
  databases: z.record(z.string(), databaseSchema).default({}),
  pgbouncer: z.object({ poolMode: z.enum(['transaction', 'session']), defaultPoolSize: int }),
  stunnel: z.object({ up: z.boolean() }),
  redis: z.object({ maxMemMb: num }),
  opensearch: z.object({
    nodes: int,
    replicas: int,
    primaryShards: int,
    indices: z.array(z.string()).default(['posts-v2', 'users-v1', 'search-audit']),
  }),
  s3: fullRecord(S3_BUCKETS, bucketSchema),
});

export const containerSchema = z.object({
  name: z.string(),
  image: z.string(),
  ports: z.string(),
  createdTick: int,
});

export const obsSchema = z.object({
  containers: z.array(containerSchema),
  prometheus: z.object({
    series: num,
    baselineSeries: num,
    sizeCapGb: num,
    timeCapDays: num,
    bytesPerSeriesPerDay: num,
    cardinalityLeak: z.boolean(),
    /** Metric families with their own series counts (on top of baselineSeries). */
    families: z.array(z.object({ name: z.string(), series: num })).default([]),
    /** Metric names dropped by metric_relabel_configs. */
    dropMetrics: z.array(z.string()).default([]),
  }),
  otel: z.object({ tailSampling: z.boolean(), keepPct: num }),
  /** Value of the `sampling_baseline` recording rule (fraction of OK traces kept). */
  samplingBaseline: num.default(0.1),
});

export const ufwRuleSchema = z.object({
  port: int,
  proto: z.enum(['tcp', 'udp']),
  from: z.string(),
});

export const vmSchema = z.object({
  name: z.string(),
  ip: z.string(),
  ufw: z.array(ufwRuleSchema),
  reconcile: z.object({
    enabled: z.boolean(),
    everyTicks: int,
    lastRunTick: int,
    /** Set by `systemctl start`; the next tick runs the playbook. */
    runRequested: z.boolean(),
    log: z.array(z.string()),
  }),
});

export const eventSchema = z.object({
  tick: int,
  level: z.enum(['info', 'warn', 'error']),
  source: z.enum(['argocd', 'kube', 'rollouts', 'git', 'edge', 'data', 'obs', 'system', 'session']),
  env: envSchema.optional(),
  reason: z.string(),
  object: z.string().optional(),
  message: z.string(),
});

export const actionSourceSchema = z.enum(['cli', 'ui', 'sandbox', 'system']);

export const actionLogEntrySchema = z.object({
  tick: int,
  type: z.string(),
  source: actionSourceSchema,
  raw: z.string().optional(),
  /** Serialized action payload. */
  action: z.record(z.string(), z.unknown()),
});

export const envMetricsSchema = z.object({
  originRps: num,
  traefikReady: int,
  traefikUtil: num,
  traefikCpuM: num,
  p99Ms: num,
  rate5xxPct: num,
  rate504Pct: num,
  s3FetchMs: num,
});

export const serviceMetricsSchema = z.object({
  rps: num,
  cpuM: num,
  memMi: num,
  throttlePct: num,
  errorRate: num,
  readyPods: int,
  pods: int,
  oomKills: int,
});

export const metricsSchema = z.object({
  tick: int,
  edge: z.object({
    edgeRps: num,
    cacheableRps: num,
    hitPct: num,
    botRps: num,
    wafBlockedRps: num,
    wafFalsePositiveRps: num,
    retryRps: num,
    rate504Pct: num,
    rate5xxPct: num,
  }),
  env: fullRecord(ENVS, envMetricsSchema),
  services: fullRecord(ENVS, fullRecord(WORKLOAD_NAMES, serviceMetricsSchema)),
  slo: z.object({
    target: num,
    errorRatePct: num,
    burnRate: num,
    budgetRemainingPct: num,
    /** What the SLO dashboard shows after the sampling_baseline correction. */
    reportedBudgetPct: num.default(100),
  }),
  data: z.object({ dbLatencyMs: num, maxDeadRatio: num, pgConnections: num }),
  obs: z.object({
    series: num,
    retentionDays: num,
    tsdbSizeGb: num,
    obsMemPct: num,
    /** Seconds the 30-day SLO tile query takes (Grafana gives up at 30). */
    sloQuerySec: num.default(0),
    /** Environments whose OTLP exports the Obs-VM firewall drops. */
    blockedExportEnvs: z.array(envSchema).default([]),
  }),
  storage: z
    .object({ backupsGb: num, noncurrentGb: num, orphanGi: num })
    .default({ backupsGb: 0, noncurrentGb: 0, orphanGi: 0 }),
  egressErrorRps: num,
});

/** Live state of the mission being played (task 14.1). Mission logic lives in src/data/missions. */
export const missionRuntimeSchema = z.object({
  id: z.string(),
  status: z.enum(['briefing', 'active', 'checkpoint', 'complete', 'abandoned']),
  /** Tick when the learner pressed Start incident. */
  startTick: int.nullable(),
  /** Tick when every objective was met. */
  metAtTick: int.nullable(),
  /** Consecutive passing ticks per objective. */
  streaks: z.record(z.string(), int.nonnegative()),
  /** First tick each objective counted as met (for the timeline). */
  firstMetTick: z.record(z.string(), int),
  /** Highest hint tier revealed per objective. */
  hintsUsed: z.record(z.string(), z.number().int().min(0).max(3)),
  /** Anti-pattern id → tick it was detected. */
  antiPatterns: z.record(z.string(), int),
  checkpoint: z.object({ optionId: z.string(), correct: z.boolean() }).nullable(),
});

export const worldSchema = z.object({
  version: z.literal(WORLD_VERSION),
  seed: int,
  rngState: int,
  tick: int,
  clusters: fullRecord(ENVS, clusterSchema),
  edge: edgeSchema,
  traffic: trafficSchema,
  network: z.object({ natAttached: z.boolean() }),
  git: gitSchema,
  argo: z.object({ apps: z.record(z.string(), argoAppSchema) }),
  data: dataSchema,
  obs: obsSchema,
  faults: z.record(z.enum(FAULT_IDS), z.object({ since: int })),
  session: z.object({
    kubeContext: envSchema,
    tshLoggedIn: z.boolean(),
    tshExpiresTick: int.nullable(),
    tshDb: z.string().nullable(),
    /** Local `tsh proxy db` tunnels: port → database. */
    dbTunnels: z.record(z.string(), z.string()).default({}),
  }),
  vms: z.record(z.string(), vmSchema).default({}),
  /** Cloud block volumes behind PersistentVolumes. 'available' means attached to nothing. */
  volumes: z
    .record(
      z.string(),
      z.object({
        env: envSchema,
        sizeGi: num,
        state: z.enum(['in-use', 'available']),
        pv: z.string().nullable(),
        createdTick: int,
      }),
    )
    .default({}),
  /** External providers that check a credential (provider → which secret key it accepts). */
  external: z
    .record(
      z.string(),
      z.object({ env: envSchema, secretName: z.string(), key: z.string(), accepts: z.string() }),
    )
    .default({}),
  slo: z.object({ target: num, budgetConsumed: num }),
  metrics: metricsSchema,
  events: z.array(eventSchema),
  actionLog: z.array(actionLogEntrySchema),
  mission: missionRuntimeSchema.optional(),
});
