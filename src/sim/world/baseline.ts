/**
 * Healthy baseline for every workload in every environment. initialWorld() builds the World
 * from this, and faults use it to restore the fields they changed.
 */
import { ENVS } from '../../data/network';
import { WORKLOAD_NAMES } from './schema';
import type { EnvId, Resources, Workload, WorkloadName } from './types';
import {
  ANSIBLE_HOST_VARS_PATH,
  BASELINE_UFW,
  OTEL_GATEWAY_PATH,
  PROMETHEUS_PATH,
  renderHostVars,
  renderOtelGateway,
  renderPrometheus,
  renderSloRules,
  SLO_RULES_PATH,
  type JobsValues,
} from './opsConfig';
import { renderValues, valuesPath, type AppValues } from './values';

export const REGISTRY = 'registry.dev.pulsegrid.sim';
export const APP_NAMESPACE = 'pulsegrid';

export interface WorkloadSpec {
  name: WorkloadName;
  namespace: string;
  port: number;
  tag: string;
  replicas: Record<EnvId, number>;
  resources: Resources;
  profile: Workload['profile'];
  dependsOn: Workload['dependsOn'];
}

const res = (cpuReqM: number, memReqMi: number, cpuLimM: number, memLimMi: number): Resources => ({
  cpuReqM,
  memReqMi,
  cpuLimM,
  memLimMi,
});

const profile = (p: Partial<Workload['profile']>): Workload['profile'] => ({
  trafficShare: 0,
  backgroundRps: 0,
  cpuBaseM: 30,
  cpuMPerRps: 1,
  memBaseMi: 150,
  memMiPerRps: 0.2,
  memSpikeFrac: 0.1,
  appLatencyMs: 30,
  baseErrorRate: 0.0002,
  tagErrorRates: {},
  needsEgress: false,
  ...p,
});

export const WORKLOAD_SPECS: Record<WorkloadName, WorkloadSpec> = {
  'pulse-web': {
    name: 'pulse-web',
    namespace: APP_NAMESPACE,
    port: 3000,
    tag: 'v3.8.2',
    replicas: { dev: 1, stage: 2, prod: 3 },
    resources: res(200, 256, 500, 512),
    profile: profile({
      trafficShare: 0.25,
      cpuBaseM: 50,
      cpuMPerRps: 0.8,
      memBaseMi: 180,
      memMiPerRps: 0.3,
      appLatencyMs: 45,
    }),
    dependsOn: [{ service: 'pulse-api', port: 8080, share: 0.6 }],
  },
  'pulse-api': {
    name: 'pulse-api',
    namespace: APP_NAMESPACE,
    port: 8080,
    tag: 'v2.4.0',
    replicas: { dev: 1, stage: 2, prod: 3 },
    resources: res(250, 384, 750, 768),
    profile: profile({
      trafficShare: 0.55,
      cpuBaseM: 60,
      cpuMPerRps: 1.6,
      memBaseMi: 300,
      memMiPerRps: 0.5,
      appLatencyMs: 40,
    }),
    dependsOn: [{ service: 'auth-core', port: 8443, share: 0.3 }],
  },
  'media-worker': {
    name: 'media-worker',
    namespace: APP_NAMESPACE,
    port: 9000,
    tag: 'v1.12.0',
    replicas: { dev: 1, stage: 2, prod: 2 },
    resources: res(500, 1536, 1000, 1792),
    profile: profile({
      backgroundRps: 20,
      cpuBaseM: 200,
      cpuMPerRps: 8,
      memBaseMi: 1300,
      memMiPerRps: 0,
      memSpikeFrac: 0.3,
      needsEgress: true,
    }),
    dependsOn: [],
  },
  'img-proxy': {
    name: 'img-proxy',
    namespace: APP_NAMESPACE,
    port: 8081,
    tag: 'v0.9.4',
    replicas: { dev: 1, stage: 2, prod: 3 },
    resources: res(250, 256, 1000, 512),
    profile: profile({
      cpuBaseM: 40,
      cpuMPerRps: 0.9,
      memBaseMi: 200,
      memMiPerRps: 0.2,
      appLatencyMs: 25,
    }),
    dependsOn: [],
  },
  'realtime-hub': {
    name: 'realtime-hub',
    namespace: APP_NAMESPACE,
    port: 8090,
    tag: 'v1.3.1',
    replicas: { dev: 1, stage: 2, prod: 3 },
    resources: res(200, 256, 500, 512),
    profile: profile({
      trafficShare: 0.1,
      cpuBaseM: 40,
      cpuMPerRps: 1.2,
      memBaseMi: 220,
      memMiPerRps: 0.4,
      appLatencyMs: 20,
    }),
    dependsOn: [{ service: 'auth-core', port: 8443, share: 0.2 }],
  },
  'auth-core': {
    name: 'auth-core',
    namespace: APP_NAMESPACE,
    port: 8443,
    tag: 'v4.1.0',
    replicas: { dev: 1, stage: 2, prod: 3 },
    resources: res(150, 192, 500, 384),
    profile: profile({
      trafficShare: 0.1,
      cpuBaseM: 30,
      cpuMPerRps: 1.5,
      memBaseMi: 160,
      memMiPerRps: 0.2,
      appLatencyMs: 25,
    }),
    dependsOn: [],
  },
  'notify-svc': {
    name: 'notify-svc',
    namespace: APP_NAMESPACE,
    port: 8070,
    tag: 'v2.0.3',
    replicas: { dev: 1, stage: 2, prod: 2 },
    resources: res(100, 128, 250, 256),
    profile: profile({
      backgroundRps: 15,
      cpuBaseM: 20,
      cpuMPerRps: 1,
      memBaseMi: 120,
      memMiPerRps: 0.5,
      needsEgress: true,
    }),
    dependsOn: [],
  },
  'search-idx': {
    name: 'search-idx',
    namespace: APP_NAMESPACE,
    port: 8060,
    tag: 'v1.6.0',
    replicas: { dev: 1, stage: 2, prod: 2 },
    resources: res(200, 384, 500, 768),
    profile: profile({
      backgroundRps: 30,
      cpuBaseM: 50,
      cpuMPerRps: 2,
      memBaseMi: 260,
      memMiPerRps: 1,
    }),
    dependsOn: [],
  },
  'events-olap': {
    name: 'events-olap',
    namespace: APP_NAMESPACE,
    port: 8050,
    tag: 'v0.7.2',
    replicas: { dev: 1, stage: 2, prod: 2 },
    resources: res(200, 256, 500, 512),
    profile: profile({
      backgroundRps: 200,
      cpuBaseM: 40,
      cpuMPerRps: 0.4,
      memBaseMi: 200,
      memMiPerRps: 0.1,
    }),
    dependsOn: [],
  },
  traefik: {
    name: 'traefik',
    namespace: 'traefik',
    port: 443,
    tag: 'v3.1.4',
    replicas: { dev: 1, stage: 1, prod: 3 },
    resources: res(250, 128, 1000, 256),
    profile: profile({
      cpuBaseM: 30,
      cpuMPerRps: 1,
      memBaseMi: 90,
      memMiPerRps: 0.02,
      memSpikeFrac: 0.05,
      appLatencyMs: 2,
    }),
    dependsOn: [],
  },
};

/**
 * Requests per second one Traefik replica can route: its CPU limit (1000m) minus idle cost
 * (30m), at 1m of CPU per request per second.
 */
export const TRAEFIK_RPS_PER_REPLICA = 970;

export function imageRepository(name: WorkloadName): string {
  return name === 'traefik' ? `${REGISTRY}/mirror/traefik` : `${REGISTRY}/${name}`;
}

/** Workloads that use an Argo Rollout (Blue-Green) instead of a Deployment. */
export function isRollout(name: WorkloadName, env: EnvId): boolean {
  return name === 'pulse-api' && env === 'prod';
}

/** auth-core in prod ships with an explicit allow-list. dev and stage start without a policy. */
export function baselineNetworkPolicy(name: WorkloadName, env: EnvId): AppValues['networkPolicy'] {
  if (name === 'auth-core' && env === 'prod') {
    return {
      enabled: true,
      ingress: [{ from: [{ app: 'pulse-api' }, { app: 'realtime-hub' }], ports: [8443] }],
    };
  }
  return { enabled: false, ingress: [] };
}

export function baselineValues(name: WorkloadName, env: EnvId): AppValues {
  const spec = WORKLOAD_SPECS[name];
  return {
    image: { repository: imageRepository(name), tag: spec.tag },
    replicaCount: spec.replicas[env],
    resources: { ...spec.resources },
    networkPolicy: baselineNetworkPolicy(name, env),
    ...(isRollout(name, env)
      ? { rollout: { strategy: 'blueGreen' as const, autoPromotionEnabled: false } }
      : {}),
  };
}

export function baselineValuesText(name: WorkloadName, env: EnvId): string {
  return renderValues(name, env, baselineValues(name, env));
}

export function allBaselineFiles(): Record<string, string> {
  const files: Record<string, string> = {};
  for (const env of ENVS) {
    for (const name of WORKLOAD_NAMES) files[valuesPath(name, env)] = baselineValuesText(name, env);
  }
  return files;
}

export function appName(name: WorkloadName, env: EnvId): string {
  return `${name}-${env}`;
}

/** Healthy prod CronJobs (the platform-jobs chart). */
export function baselineJobs(): JobsValues {
  return {
    cronJobs: {
      'pg-backup': {
        schedule: '0 2 * * *',
        task: 'pg-dump',
        suspend: false,
        bucket: 'pulsegrid-backups',
      },
      'backup-retention': {
        schedule: '30 2 * * *',
        task: 's3-retention',
        suspend: false,
        bucket: 'pulsegrid-backups',
        keepDays: 7,
      },
      'bucket-quota-monitor': {
        schedule: '0 * * * *',
        task: 's3-quota-scan',
        suspend: false,
        bucket: 'pulsegrid-backups',
        timeoutSeconds: 120,
      },
      'notify-digest': {
        schedule: '0 8 * * *',
        task: 'webhook-digest',
        suspend: false,
        webhookSecretRef: { name: 'notify-webhook', key: 'url' },
      },
    },
  };
}

export const WEBHOOK_TOKEN_LIVE = 'whk_FAKE_live_0001';
export const WEBHOOK_URL = 'https://hooks.dev.pulsegrid.sim/notify/FAKE-digest-0001';

/** Ops files applied to the Obs-VM by Ansible, in their healthy state. */
export function baselineOpsFiles(): Record<string, string> {
  return {
    [ANSIBLE_HOST_VARS_PATH]: renderHostVars(BASELINE_UFW),
    [PROMETHEUS_PATH]: renderPrometheus({ timeCapDays: 30, sizeCapGb: 10 }),
    [SLO_RULES_PATH]: renderSloRules(0.1),
    [OTEL_GATEWAY_PATH]: renderOtelGateway(10),
  };
}
