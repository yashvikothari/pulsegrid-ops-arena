/** Every learner or system action that changes the World (R10.9, design.md §7). */
import type { FaultId } from '../../types/content';
import type { BucketName } from '../../data/network';
import type { EdgeConfig, EnvId, Resources, WafRule, WorkloadName } from '../world/types';

export type Action =
  /** A read-only CLI command. Recorded so missions can credit diagnostics. */
  | { type: 'cli/run' }
  | { type: 'session/useContext'; env: EnvId }
  | { type: 'kube/scale'; env: EnvId; name: WorkloadName; replicas: number }
  | { type: 'kube/setImage'; env: EnvId; name: WorkloadName; tag: string }
  | { type: 'kube/patchResources'; env: EnvId; name: WorkloadName; resources: Partial<Resources> }
  | { type: 'kube/rolloutUndo'; env: EnvId; name: WorkloadName }
  | { type: 'kube/deletePod'; env: EnvId; pod: string }
  | { type: 'kube/deleteNetworkPolicy'; env: EnvId; name: string }
  | {
      type: 'rollouts/promote' | 'rollouts/abort' | 'rollouts/retry';
      env: EnvId;
      name: WorkloadName;
    }
  | { type: 'argo/setPolicy'; app: string; autoSync?: boolean; selfHeal?: boolean }
  | { type: 'argo/sync'; app: string }
  | { type: 'argo/syncComplete'; app: string }
  | { type: 'git/editFile'; path: string; content: string }
  | { type: 'git/discard'; path?: string }
  | { type: 'git/commit'; message: string }
  | { type: 'git/commitAndPush'; path: string; content: string; message: string }
  | { type: 'git/revert'; sha: string }
  | { type: 'git/push' }
  | { type: 'git/pull' }
  | {
      type: 'edge/update';
      patch: Partial<Omit<EdgeConfig, 'wafRules' | 'imgproxyRule'>> & {
        imgproxyRule?: Partial<EdgeConfig['imgproxyRule']>;
      };
    }
  | {
      type: 'edge/wafRule';
      id: string;
      mode?: WafRule['mode'];
      addException?: string;
      removeException?: string;
    }
  | { type: 'tsh/login'; user?: string }
  | { type: 'tsh/logout' }
  | { type: 'tsh/dbLogin'; db: string }
  | { type: 'db/vacuum'; table?: string; db?: string; full?: boolean }
  | { type: 'db/reindex'; index: string; db?: string }
  | { type: 'tsh/proxyDb'; db: string; port: number }
  | { type: 'kube/deletePvc'; env: EnvId; name: string }
  | { type: 'kube/deletePv'; env: EnvId; name: string }
  | { type: 'kube/patchPv'; env: EnvId; name: string; reclaimPolicy: 'Retain' | 'Delete' }
  /** A read-only query, recorded the way the Teleport audit log records DB sessions. */
  | { type: 'db/read'; db: string; view: string }
  | { type: 'db/setAutovacuum'; db?: string; table: string; on: boolean }
  | { type: 'kube/patchSecret'; env: EnvId; name: string; data: Record<string, string> }
  | { type: 'jobs/trigger'; env: EnvId; name: string }
  | { type: 'cloud/deleteVolume'; volumeId: string }
  | {
      type: 's3/putLifecycle';
      bucket: BucketName;
      rule: { noncurrentDays: number | null; expiredObjectDeleteMarker: boolean } | null;
    }
  | { type: 'opensearch/setReplicas'; replicas: number }
  | { type: 'opensearch/deleteIndex'; index: string }
  | { type: 'vm/ufwAllow'; vm: string; port: number; proto: 'tcp' | 'udp'; from: string }
  | { type: 'vm/ufwDelete'; vm: string; port: number; from: string }
  | { type: 'vm/reconcile'; vm: string; op: 'start' | 'stop' | 'enable' | 'disable' }
  | { type: 's3/rm'; bucket: BucketName; key: string; recursive?: boolean }
  | { type: 's3/deleteVersion'; bucket: BucketName; key: string; versionId: string }
  | { type: 's3/setVersioning'; bucket: BucketName; status: 'Enabled' | 'Suspended' }
  | { type: 'fault/set'; id: FaultId; on: boolean }
  | { type: 'mission/begin' }
  | { type: 'mission/revealHint'; objectiveId: string; tier: 1 | 2 | 3 }
  | { type: 'mission/answerCheckpoint'; optionId: string }
  | { type: 'mission/abandon' };

export type ActionType = Action['type'];

export interface ActionMeta {
  source: 'cli' | 'ui' | 'sandbox' | 'system';
  /** The raw CLI line, when the action came from the terminal. */
  raw?: string;
}

export type ActionResult = { ok: true; message?: string } | { ok: false; error: string };
