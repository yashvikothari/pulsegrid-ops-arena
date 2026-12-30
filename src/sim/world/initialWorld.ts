/** Builds the healthy PulseGrid baseline World (task 6.1, design.md §6). */
import { produce } from 'immer';
import { ENVS, PRIVATE_IPS, PUBLIC_IPS, SUBNETS } from '../../data/network';
import { BASELINE_UFW, JOBS_APP, jobsValuesPath, OBS_VM, renderJobsValues } from './opsConfig';
import { applyJobs } from '../controllers/jobs';
import {
  ensureReplicaSet,
  newPod,
  readSecrets,
  schedulePending,
  STARTUP_TICKS,
} from '../controllers/kube';
import { upsertPolicy } from '../controllers/apply';
import { createRng, type Rng } from '../engine/rng';
import { runStages } from '../engine/tick';
import { emptyMetrics } from '../metrics';
import {
  allBaselineFiles,
  appName,
  baselineJobs,
  baselineOpsFiles,
  baselineValues,
  imageRepository,
  WEBHOOK_TOKEN_LIVE,
  WEBHOOK_URL,
  isRollout,
  WORKLOAD_SPECS,
} from './baseline';
import { makeCommit } from './git';
import { WORKLOAD_NAMES, WORLD_VERSION } from './schema';
import type { ArgoApp, Cluster, Commit, EnvId, KubeNode, Workload, World } from './types';
import { renderValues, valuesPath } from './values';

/** Ticks between Ansible reconcile runs (hourly on real hosts; compressed in the sim). */
export const RECONCILE_EVERY_TICKS = 10;

/** Objects in the baseline were created this many ticks before tick 0 (about 3 days). */
const AGE_TICKS = 130_000;

function nodeIp(subnet: string, host: number): string {
  const base = subnet.split('/')[0]?.split('.').slice(0, 3).join('.');
  return `${base}.${host}`;
}

function nodesFor(env: EnvId): KubeNode[] {
  if (env === 'dev') {
    return [
      {
        name: 'dev-k3s-01',
        ip: nodeIp(SUBNETS.devK3s.cidr, 11),
        zone: 'sim-a',
        cpuAllocM: 4000,
        memAllocMi: 7680,
        createdTick: -AGE_TICKS * 3,
      },
    ];
  }
  if (env === 'stage') {
    return [1, 2].map((i) => ({
      name: `stage-node-0${i}`,
      ip: nodeIp(SUBNETS.stage.cidr, 10 + i),
      zone: i === 1 ? 'sim-a' : 'sim-b',
      cpuAllocM: 3800,
      memAllocMi: 4096,
      createdTick: -AGE_TICKS * 2,
    }));
  }
  return [
    { name: 'prod-node-a1', ip: nodeIp(SUBNETS.prodA.cidr, 11), zone: 'sim-a' },
    { name: 'prod-node-a2', ip: nodeIp(SUBNETS.prodA.cidr, 12), zone: 'sim-a' },
    { name: 'prod-node-b1', ip: nodeIp(SUBNETS.prodB.cidr, 11), zone: 'sim-b' },
    { name: 'prod-node-b2', ip: nodeIp(SUBNETS.prodB.cidr, 12), zone: 'sim-b' },
  ].map((n) => ({ ...n, cpuAllocM: 4000, memAllocMi: 7680, createdTick: -AGE_TICKS * 2 }));
}

function buildWorkload(name: (typeof WORKLOAD_NAMES)[number], env: EnvId, rng: Rng): Workload {
  const spec = WORKLOAD_SPECS[name];
  const v = baselineValues(name, env);
  const created = -AGE_TICKS - rng.int(20_000);
  const wl: Workload = {
    name,
    kind: isRollout(name, env) ? 'Rollout' : 'Deployment',
    namespace: spec.namespace,
    image: imageRepository(name),
    tag: v.image.tag,
    replicas: v.replicaCount,
    resources: { ...v.resources },
    replicaSets: [],
    currentRs: '',
    pods: [],
    profile: { ...spec.profile, tagErrorRates: { ...spec.profile.tagErrorRates } },
    dependsOn: spec.dependsOn.map((d) => ({ ...d })),
    port: spec.port,
    createdTick: created,
    secretRefs:
      name === 'notify-svc' && env === 'prod'
        ? [{ env: 'WEBHOOK_TOKEN', secretName: 'notify-webhook', key: 'token' }]
        : [],
  };
  wl.currentRs = ensureReplicaSet(wl, created);
  if (wl.kind === 'Rollout') {
    wl.rollout = {
      strategy: 'blueGreen',
      autoPromotionEnabled: v.rollout?.autoPromotionEnabled ?? false,
      activeRs: wl.currentRs,
      phase: 'Healthy',
      message: '',
    };
  }
  for (let i = 0; i < wl.replicas; i++) {
    const p = newPod(wl, wl.currentRs, created, rng);
    p.createdTick = created + rng.int(5000);
    wl.pods.push(p);
  }
  return wl;
}

function buildCluster(env: EnvId, rng: Rng): Cluster {
  const workloads = Object.fromEntries(
    WORKLOAD_NAMES.map((n) => [n, buildWorkload(n, env, rng)]),
  ) as Cluster['workloads'];
  const c: Cluster = {
    env,
    name: env === 'dev' ? 'dev-k3s' : `${env}-managed`,
    flavor: env === 'dev' ? 'k3s' : 'managed',
    cni: env === 'dev' ? 'flannel' : env === 'stage' ? 'calico' : 'cilium',
    version: env === 'dev' ? 'v1.30.4+k3s1' : 'v1.30.4',
    nodes: nodesFor(env),
    workloads,
    networkPolicies: [],
    pvcs:
      env === 'prod'
        ? [
            {
              name: 'media-worker-scratch',
              namespace: 'pulsegrid',
              capacityGi: 50,
              storageClass: 'gp3-retain',
              reclaimPolicy: 'Retain',
              volume: 'pvc-3c1e9a70',
              createdTick: -AGE_TICKS,
              usedBy: 'media-worker',
              status: 'Bound',
            },
            {
              name: 'search-idx-cache',
              namespace: 'pulsegrid',
              capacityGi: 20,
              storageClass: 'gp3',
              reclaimPolicy: 'Delete',
              volume: 'pvc-8f42d1b6',
              createdTick: -AGE_TICKS,
              usedBy: 'search-idx',
              status: 'Bound',
            },
          ]
        : [
            {
              name: 'search-idx-cache',
              namespace: 'pulsegrid',
              capacityGi: 5,
              storageClass: env === 'dev' ? 'local-path' : 'gp3',
              reclaimPolicy: 'Delete',
              volume: env === 'dev' ? 'pvc-d07a55e1' : 'pvc-51b9c0e4',
              createdTick: -AGE_TICKS,
              usedBy: 'search-idx',
              status: 'Bound',
            },
          ],
    pdbs:
      env === 'prod'
        ? [
            {
              name: 'pulse-api-pdb',
              namespace: 'pulsegrid',
              app: 'pulse-api',
              minAvailable: 2,
              createdTick: -AGE_TICKS,
            },
            {
              name: 'auth-core-pdb',
              namespace: 'pulsegrid',
              app: 'auth-core',
              minAvailable: 2,
              createdTick: -AGE_TICKS,
            },
          ]
        : env === 'stage'
          ? [
              {
                name: 'auth-core-pdb',
                namespace: 'pulsegrid',
                app: 'auth-core',
                minAvailable: 1,
                createdTick: -AGE_TICKS,
              },
            ]
          : [],
    dynamicRps: env === 'stage' ? 60 : 10,
    pvs: [],
    cronJobs: {},
    secrets:
      env === 'prod'
        ? {
            'notify-webhook': {
              data: { token: WEBHOOK_TOKEN_LIVE, url: WEBHOOK_URL },
              rev: 1,
              createdTick: -AGE_TICKS,
              updatedTick: -AGE_TICKS,
            },
          }
        : {},
  };
  c.pvs = c.pvcs.map((pvc) => ({
    name: pvc.volume,
    capacityGi: pvc.capacityGi,
    storageClass: pvc.storageClass,
    reclaimPolicy: pvc.reclaimPolicy,
    status: 'Bound' as const,
    claim: `${pvc.namespace}/${pvc.name}`,
    createdTick: pvc.createdTick,
  }));
  if (env === 'prod') applyJobs(c, baselineJobs(), -AGE_TICKS);
  for (const name of WORKLOAD_NAMES)
    upsertPolicy(c, name, baselineValues(name, env).networkPolicy, -AGE_TICKS);
  return c;
}

/** Baseline repo history: a bootstrap commit and a few realistic follow-ups. */
function buildGitHistory(): Commit[] {
  const files = {
    ...allBaselineFiles(),
    [jobsValuesPath('prod')]: renderJobsValues('prod', baselineJobs()),
    ...baselineOpsFiles(),
  };
  const older = (
    name: (typeof WORKLOAD_NAMES)[number],
    env: EnvId,
    patch: (v: ReturnType<typeof baselineValues>) => void,
  ) => {
    const v = baselineValues(name, env);
    patch(v);
    return renderValues(name, env, v);
  };
  const root: Record<string, string> = { ...files };
  root[valuesPath('auth-core', 'prod')] = older('auth-core', 'prod', (v) => {
    v.networkPolicy = { enabled: false, ingress: [] };
  });
  root[valuesPath('pulse-web', 'prod')] = older('pulse-web', 'prod', (v) => {
    v.image.tag = 'v3.8.1';
  });
  for (const env of ENVS) {
    root[valuesPath('pulse-api', env)] = older('pulse-api', env, (v) => {
      v.image.tag = 'v2.3.9';
    });
  }
  const CI = 'ci-bot <ci@dev.pulsegrid.sim>';
  const OPS = 'platform-team <platform@dev.pulsegrid.sim>';
  const steps: [string, string, string, string[], number][] = [
    ['3f2a9b1', 'chore: bootstrap PulseGrid GitOps repo', OPS, [], -AGE_TICKS - 40_000],
    [
      '8d41e07',
      'feat(auth-core): allow pulse-api and realtime-hub ingress in prod',
      OPS,
      [valuesPath('auth-core', 'prod')],
      -AGE_TICKS + 2_000,
    ],
    [
      'b72c5a0',
      'ci: bump pulse-web prod to v3.8.2',
      CI,
      [valuesPath('pulse-web', 'prod')],
      -AGE_TICKS + 30_000,
    ],
    ['4e9d1c3', 'ci: bump pulse-api dev to v2.4.0', CI, [valuesPath('pulse-api', 'dev')], -40_000],
    [
      '91ab7f2',
      'ci: bump pulse-api stage to v2.4.0',
      CI,
      [valuesPath('pulse-api', 'stage')],
      -25_000,
    ],
    ['c58e2d4', 'ci: bump pulse-api prod to v2.4.0', CI, [valuesPath('pulse-api', 'prod')], -9_000],
  ];
  const commits: Commit[] = [];
  let parent: string | null = null;
  for (const [sha, message, author, paths, tick] of steps) {
    const changes =
      parent === null ? root : Object.fromEntries(paths.map((p) => [p, files[p] ?? '']));
    const c = makeCommit(parent, message, author, tick, changes, sha);
    commits.push(c);
    parent = c.sha;
  }
  return commits;
}

function buildArgoApps(head: string): Record<string, ArgoApp> {
  const apps: Record<string, ArgoApp> = {};
  for (const env of ENVS) {
    for (const name of WORKLOAD_NAMES) {
      const n = appName(name, env);
      apps[n] = {
        name: n,
        env,
        kind: 'workload',
        workload: name,
        path: valuesPath(name, env),
        autoSync: true,
        selfHeal: true,
        sync: 'Synced',
        health: 'Healthy',
        syncedRevision: head,
        history: [{ id: 1, revision: head, tick: -9_000 }],
      };
    }
  }
  const jobs = `${JOBS_APP}-prod`;
  apps[jobs] = {
    name: jobs,
    env: 'prod',
    kind: 'jobs',
    path: jobsValuesPath('prod'),
    autoSync: true,
    selfHeal: true,
    sync: 'Synced',
    health: 'Healthy',
    syncedRevision: head,
    history: [{ id: 1, revision: head, tick: -9_000 }],
  };
  return apps;
}

function buildWorld(seed: number): World {
  const rng = createRng(seed);
  const clusters = {
    dev: buildCluster('dev', rng),
    stage: buildCluster('stage', rng),
    prod: buildCluster('prod', rng),
  };
  const commits = buildGitHistory();
  const head = commits[commits.length - 1]?.sha ?? '';
  const w: World = {
    version: WORLD_VERSION,
    seed,
    rngState: rng.state,
    tick: 0,
    clusters,
    edge: {
      dnsMode: 'proxied',
      cacheKeyQuery: 'allowlist',
      varyHandling: 'normalize',
      imgproxyRule: { enabled: true, edgeTtlSec: 86_400, normalizeKey: true },
      wafRules: [
        {
          id: 'sqli-generic-942',
          name: 'SQL injection (generic)',
          mode: 'log',
          fpRate: 0.06,
          paths: ['/imgproxy/*'],
          pathExceptions: [],
        },
        {
          id: 'xss-941',
          name: 'Cross-site scripting',
          mode: 'block',
          fpRate: 0,
          paths: [],
          pathExceptions: [],
        },
        {
          id: 'login-rate-limit',
          name: 'Login rate limit',
          mode: 'block',
          fpRate: 0,
          paths: ['/api/v1/login'],
          pathExceptions: [],
        },
      ],
      botManagement: false,
      originTimeoutSec: 10,
    },
    traffic: {
      imgRps: 1000,
      dynamicRps: 800,
      crawler: {
        active: false,
        rps: 150,
        sourceIp: PUBLIC_IPS.devVmPublic,
        userAgent: 'pulse-crawler-dev/0.3',
      },
    },
    network: { natAttached: true },
    git: { commits, localHead: head, remoteHead: head, workingTree: {} },
    argo: { apps: buildArgoApps(head) },
    data: {
      postgres: {
        autovacuum: true,
        tables: [
          { name: 'posts', liveTup: 4_200_000, deadTup: 60_000, lastAutovacuumTick: -400 },
          { name: 'sessions', liveTup: 900_000, deadTup: 15_000, lastAutovacuumTick: -150 },
          { name: 'feed_events', liveTup: 12_000_000, deadTup: 200_000, lastAutovacuumTick: -90 },
          { name: 'users', liveTup: 650_000, deadTup: 5_000, lastAutovacuumTick: -2_000 },
        ],
        indexes: [
          { name: 'posts_pkey', table: 'posts', scans: 9_210_442, sizeMb: 180, bloatPct: 4 },
          {
            name: 'feed_events_created_idx',
            table: 'feed_events',
            scans: 3_120_008,
            sizeMb: 610,
            bloatPct: 6,
          },
          {
            name: 'sessions_user_idx',
            table: 'sessions',
            scans: 1_882_310,
            sizeMb: 40,
            bloatPct: 3,
          },
        ],
        maxConnections: 200,
      },
      pgbouncer: { poolMode: 'transaction', defaultPoolSize: 40 },
      stunnel: { up: true },
      redis: { maxMemMb: 2048 },
      databases: {
        'pg-stage': {
          autovacuum: true,
          tables: [
            { name: 'posts', liveTup: 400_000, deadTup: 6_000, lastAutovacuumTick: -300 },
            { name: 'feed_events', liveTup: 1_100_000, deadTup: 21_000, lastAutovacuumTick: -120 },
          ],
          indexes: [
            {
              name: 'feed_events_created_idx',
              table: 'feed_events',
              scans: 210_004,
              sizeMb: 60,
              bloatPct: 5,
            },
          ],
        },
        'pg-dev': {
          autovacuum: true,
          tables: [
            { name: 'posts', liveTup: 80_000, deadTup: 1_500, lastAutovacuumTick: -500 },
            { name: 'feed_events', liveTup: 600_000, deadTup: 9_000, lastAutovacuumTick: -200 },
          ],
          indexes: [
            {
              name: 'feed_events_created_idx',
              table: 'feed_events',
              scans: 41_220,
              sizeMb: 35,
              bloatPct: 5,
            },
          ],
        },
      },
      opensearch: {
        nodes: 1,
        replicas: 0,
        primaryShards: 5,
        indices: ['posts-v2', 'users-v1', 'search-audit'],
      },
      s3: {
        'pulsegrid-media-prod': {
          versioning: 'Enabled',
          archive: { noncurrentVersions: 0, noncurrentGb: 0, deleteMarkers: 0 },
          lifecycle: null,
          objects: {
            'originals/hero.jpg': [
              { versionId: 'v3Kq9FAKEa1', size: 482_133, tick: -50_000, isDeleteMarker: false },
            ],
            'originals/avatar-0192.png': [
              { versionId: 'p8LmFAKEb2', size: 38_412, tick: -30_000, isDeleteMarker: false },
            ],
            'originals/launch-banner.webp': [
              { versionId: 'Zt2xFAKEc4', size: 210_876, tick: -8_000, isDeleteMarker: false },
              { versionId: 'Qe7rFAKEc3', size: 198_004, tick: -60_000, isDeleteMarker: false },
            ],
            'thumbs/w_640/hero.jpg': [
              { versionId: 'Hn5sFAKEd5', size: 64_220, tick: -49_000, isDeleteMarker: false },
            ],
          },
        },
        'pulsegrid-media-stage': {
          versioning: 'Disabled',
          archive: { noncurrentVersions: 0, noncurrentGb: 0, deleteMarkers: 0 },
          lifecycle: null,
          objects: {
            'originals/hero.jpg': [
              { versionId: 'null', size: 482_133, tick: -20_000, isDeleteMarker: false },
            ],
            'originals/test-upload.png': [
              { versionId: 'null', size: 12_004, tick: -1_000, isDeleteMarker: false },
            ],
          },
        },
        'pulsegrid-backups': {
          versioning: 'Enabled',
          archive: { noncurrentVersions: 0, noncurrentGb: 0, deleteMarkers: 0 },
          lifecycle: { noncurrentDays: 30, expiredObjectDeleteMarker: true },
          objects: {
            'pg/daily-0001.dump': [
              {
                versionId: 'Bk1aFAKEe6',
                size: 3_400_000_000,
                tick: -86_000,
                isDeleteMarker: false,
              },
            ],
            'pg/daily-0002.dump': [
              {
                versionId: 'Bk2bFAKEe7',
                size: 3_420_000_000,
                tick: -43_000,
                isDeleteMarker: false,
              },
            ],
          },
        },
      },
    },
    obs: {
      containers: [
        {
          name: 'otel-collector',
          image: 'otel/opentelemetry-collector-contrib:0.111.0',
          ports: '4317-4318/tcp',
          createdTick: -AGE_TICKS,
        },
        {
          name: 'prometheus',
          image: 'prom/prometheus:v2.54.1',
          ports: '9090/tcp',
          createdTick: -AGE_TICKS,
        },
        { name: 'loki', image: 'grafana/loki:3.2.0', ports: '3100/tcp', createdTick: -AGE_TICKS },
        { name: 'tempo', image: 'grafana/tempo:2.6.0', ports: '3200/tcp', createdTick: -AGE_TICKS },
        {
          name: 'grafana',
          image: 'grafana/grafana:11.2.0',
          ports: '3000/tcp',
          createdTick: -AGE_TICKS,
        },
      ],
      prometheus: {
        series: 180_000,
        baselineSeries: 180_000,
        sizeCapGb: 10,
        timeCapDays: 30,
        bytesPerSeriesPerDay: 1500,
        cardinalityLeak: false,
        families: [],
        dropMetrics: [],
      },
      otel: { tailSampling: true, keepPct: 10 },
      samplingBaseline: 0.1,
    },
    faults: {},
    session: {
      kubeContext: 'prod',
      tshLoggedIn: false,
      tshExpiresTick: null,
      tshDb: null,
      dbTunnels: {},
    },
    vms: {
      [OBS_VM]: {
        name: OBS_VM,
        ip: PRIVATE_IPS.obsVm,
        ufw: BASELINE_UFW.map((u) => ({ port: u.port, proto: u.proto, from: u.from })),
        reconcile: {
          enabled: true,
          everyTicks: RECONCILE_EVERY_TICKS,
          lastRunTick: 0,
          runRequested: false,
          log: [],
        },
      },
    },
    external: {
      'push-gateway': {
        env: 'prod',
        secretName: 'notify-webhook',
        key: 'token',
        accepts: WEBHOOK_TOKEN_LIVE,
      },
    },
    volumes: {},
    slo: { target: 0.999, budgetConsumed: 0.22 },
    metrics: emptyMetrics(0),
    events: [],
    actionLog: [],
  };
  for (const env of ENVS) {
    const c = w.clusters[env];
    schedulePending(w, c, -AGE_TICKS);
    for (const wl of Object.values(c.workloads)) {
      for (const p of wl.pods) {
        p.phase = 'Running';
        p.ready = true;
        p.readyAtTick = -AGE_TICKS + STARTUP_TICKS;
        p.startedTick = p.createdTick;
        p.secretValues = readSecrets(c, wl);
      }
    }
    c.pvs.forEach((pv, i) => {
      w.volumes[`vol-sim-${env}-${String(i + 1).padStart(3, '0')}`] = {
        env,
        sizeGi: pv.capacityGi,
        state: 'in-use',
        pv: pv.name,
        createdTick: pv.createdTick,
      };
    });
  }
  w.events = [];
  return w;
}

/** A healthy World with metrics already computed. */
export function initialWorld(seed = 20260101): World {
  const base = buildWorld(seed);
  // Run the pipeline twice so per-pod usage is based on real request rates.
  return produce(base, (d) => {
    runStages(d);
    runStages(d);
    d.events = [];
  });
}
