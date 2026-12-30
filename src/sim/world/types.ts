import type { z } from 'zod';
import type {
  actionLogEntrySchema,
  argoAppSchema,
  bucketSchema,
  clusterSchema,
  cronJobSchema,
  pvSchema,
  vmSchema,
  commitSchema,
  edgeSchema,
  eventSchema,
  metricsSchema,
  missionRuntimeSchema,
  networkPolicySchema,
  nodeSchema,
  podSchema,
  resourcesSchema,
  rolloutSchema,
  wafRuleSchema,
  WORKLOAD_NAMES,
  workloadSchema,
  worldSchema,
} from './schema';

export type { EnvId, ServiceName } from '../../data/network';

export type World = z.infer<typeof worldSchema>;
export type Cluster = z.infer<typeof clusterSchema>;
export type Workload = z.infer<typeof workloadSchema>;
export type WorkloadName = (typeof WORKLOAD_NAMES)[number];
export type Pod = z.infer<typeof podSchema>;
export type KubeNode = z.infer<typeof nodeSchema>;
export type Resources = z.infer<typeof resourcesSchema>;
export type RolloutState = z.infer<typeof rolloutSchema>;
export type NetworkPolicy = z.infer<typeof networkPolicySchema>;
export type EdgeConfig = z.infer<typeof edgeSchema>;
export type WafRule = z.infer<typeof wafRuleSchema>;
export type Commit = z.infer<typeof commitSchema>;
export type ArgoApp = z.infer<typeof argoAppSchema>;
export type Bucket = z.infer<typeof bucketSchema>;
export type SimEvent = z.infer<typeof eventSchema>;
export type ActionLogEntry = z.infer<typeof actionLogEntrySchema>;
export type MetricSnapshot = z.infer<typeof metricsSchema>;
export type CronJob = z.infer<typeof cronJobSchema>;
export type PersistentVolume = z.infer<typeof pvSchema>;
export type Vm = z.infer<typeof vmSchema>;
export type MissionRuntime = z.infer<typeof missionRuntimeSchema>;
export type Health = 'healthy' | 'degraded' | 'down';
