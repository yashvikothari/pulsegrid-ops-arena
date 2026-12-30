/** Mission 2: Flannel vs Calico NetworkPolicy split + stage memory overcommit (R18, design §12). */
import { canReach, servingPods } from '../../sim/controllers/kube';
import { baselineValues } from '../../sim/world/baseline';
import { systemCommit } from '../../sim/world/gitOps';
import type { ActionLogEntry, World } from '../../sim/world/types';
import { renderValues, valuesPath } from '../../sim/world/values';
import type { MissionDef } from '../../types/content';
import { payload, pushedValues, targets } from './helpers';

export const M2_POLICY_SHA = '7be41d0';
/** Ticks without an OOM kill in stage before memory counts as stable. */
const OOM_WINDOW = 10;

const authFix = renderValues('auth-core', 'stage', {
  ...baselineValues('auth-core', 'stage'),
  networkPolicy: {
    enabled: true,
    ingress: [{ from: [{ app: 'pulse-api' }, { app: 'realtime-hub' }], ports: [8443] }],
  },
});
const mediaFix = renderValues('media-worker', 'stage', baselineValues('media-worker', 'stage'));

export const m2: MissionDef<World, ActionLogEntry> = {
  id: 'm2-cni-split',
  number: 2,
  title: 'Flannel vs Calico NetworkPolicy Split',
  pillars: ['k8s', 'edge'],
  briefing: {
    situation:
      'Platform shipped a default-deny ingress policy for auth-core. It passed every test on dev-k3s and was promoted to stage this morning. At the same time, media-worker in stage was resized to 4 replicas with small memory requests and large limits.',
    impact:
      'Logins on stage.pulsegrid.sim fail with timeouts, so QA is blocked. media-worker pods in stage keep restarting.',
    pages: [
      'PAGE stage/pulse-api: auth-core calls timing out (5xx 30%)',
      'PAGE stage/media-worker: container restarts > 5 in 10m',
    ],
  },
  parMttrSec: 480,
  faults: ['stage-mem-overcommit'],
  setup(w) {
    const deny = (env: 'dev' | 'stage') =>
      renderValues('auth-core', env, {
        ...baselineValues('auth-core', env),
        networkPolicy: { enabled: true, ingress: [] },
      });
    systemCommit(
      w,
      {
        [valuesPath('auth-core', 'dev')]: deny('dev'),
        [valuesPath('auth-core', 'stage')]: deny('stage'),
      },
      'feat(auth-core): default-deny ingress (tested on dev)',
      'platform-team <platform@dev.pulsegrid.sim>',
      M2_POLICY_SHA,
    );
  },
  objectives: [
    {
      id: 'auth-reachable',
      label:
        'stage pulse-api reaches auth-core on 8443, with a NetworkPolicy still protecting auth-core',
      check: (w) => {
        const c = w.clusters.stage;
        const protectedByPolicy = c.networkPolicies.some(
          (p) => p.podSelector.app === 'auth-core' && p.policyTypes.includes('Ingress'),
        );
        return (
          protectedByPolicy &&
          canReach(c, 'pulse-api', 'auth-core', 8443) &&
          servingPods(c.workloads['auth-core']).length > 0
        );
      },
      hints: {
        l1: 'The same policy is in dev and stage. Compare what happens when pulse-api calls auth-core in each cluster.',
        l2: 'A NetworkPolicy is only an API object. The CNI plugin enforces it. Flannel ignores policies, so dev never tested anything. Calico enforces default-deny, so stage drops every connection that no rule allows.',
        l3: {
          text: 'In Config → GitOps, edit apps/auth-core/stage/values.yaml and add an ingress rule: from app pulse-api and app realtime-hub, ports [8443]. Commit & Push.',
          command:
            'kubectl --context=stage exec deploy/pulse-api -- curl -s -m 5 http://auth-core:8443/healthz',
          why: 'An allow rule lets the callers that need auth-core through while default-deny still blocks everything else. The curl confirms the connection now succeeds.',
        },
      },
    },
    {
      id: 'no-oom',
      label: `no OOM kills in stage for ${OOM_WINDOW} ticks, with every media-worker pod ready`,
      check: (w) => {
        const recent = w.events.some(
          (e) => e.env === 'stage' && e.reason === 'OOMKilled' && e.tick > w.tick - OOM_WINDOW,
        );
        const wl = w.clusters.stage.workloads['media-worker'];
        return !recent && wl.pods.length === wl.replicas && wl.pods.every((p) => p.ready);
      },
      hints: {
        l1: 'Look at why the restarting pods last stopped, and at how full the stage nodes are.',
        l2: 'The scheduler packs pods by their memory request. Each media-worker requests 256Mi but uses about 1.4Gi, so the nodes are promised far less memory than pods really use. When real usage passes what the node has, the kernel OOM-kills a container (exit code 137).',
        l3: {
          text: 'Describe a restarting pod and the node it runs on.',
          command: 'kubectl --context=stage describe node stage-node-01',
          why: 'The node shows memory limits far above 100% of allocatable and the pods show Last State: OOMKilled, Exit Code 137. That is overcommit, not a bug in media-worker.',
        },
      },
    },
    {
      id: 'right-sized',
      label:
        'media-worker requests match real usage (request ≥ 1Gi, limit ≤ 1.5 × request) and every pod is scheduled',
      check: (w) => {
        const wl = w.clusters.stage.workloads['media-worker'];
        const r = wl.resources;
        return (
          r.memReqMi >= 1024 &&
          r.memLimMi <= r.memReqMi * 1.5 &&
          wl.pods.every((p) => p.node !== null)
        );
      },
      hints: {
        l1: 'Open apps/media-worker/stage/values.yaml and compare the requests to what the pods really use.',
        l2: 'Requests are a reservation the scheduler honors. Set them near real usage so the scheduler refuses to place more pods than the node can hold. Bigger requests mean fewer pods fit, so the replica count may have to come down too.',
        l3: {
          text: 'Set media-worker in stage to 2 replicas with memory request 1536Mi and limit 1792Mi, then Commit & Push.',
          why: 'Two pods at 1536Mi fit next to everything else on the two 4Gi nodes, and their limit sits just above peak usage. The scheduler can now keep its promise, so nothing gets OOM-killed. With 4 replicas, two pods would stay Pending.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'deleted-policy',
      label: 'Deleted the NetworkPolicy',
      why: 'Removing default-deny fixes the timeout by removing the protection. The right fix is an allow rule for the callers that need auth-core.',
      detect: (log) =>
        log.some(
          (e) =>
            (e.type === 'kube/deleteNetworkPolicy' && payload(e)['env'] === 'stage') ||
            pushedValues(e, 'auth-core', 'stage')?.networkPolicy.enabled === false,
        ),
    },
    {
      id: 'limits-not-requests',
      label: 'Raised limits without raising requests',
      why: 'Limits only cap a single container. The scheduler places pods by requests, so a higher limit with the same small request makes the overcommit worse.',
      detect: (log) =>
        log.some((e) => {
          const v = pushedValues(e, 'media-worker', 'stage');
          if (v) return v.resources.memReqMi < 1024 && v.resources.memLimMi > 2048;
          if (e.type === 'kube/patchResources' && targets(e, 'stage', 'media-worker')) {
            const res = (payload(e)['resources'] ?? {}) as Record<string, unknown>;
            return res['memLimMi'] !== undefined && res['memReqMi'] === undefined;
          }
          return false;
        }),
    },
    {
      id: 'kubectl-in-stage',
      label: 'Patched stage with kubectl while ArgoCD owns it',
      why: 'selfHeal reverts kubectl changes on the next reconcile. Change values.yaml so the fix survives.',
      detect: (log) =>
        log.some(
          (e) =>
            (e.type === 'kube/patchResources' || e.type === 'kube/scale') &&
            payload(e)['env'] === 'stage',
        ),
    },
  ],
  checkpoint: {
    prompt: 'Why did the default-deny policy pass testing in dev but break stage?',
    correctId: 'b',
    options: [
      {
        id: 'a',
        text: 'Stage runs a newer Kubernetes version that changed NetworkPolicy semantics.',
        explanation: 'No. Both clusters run v1.30 and the policy object is identical.',
      },
      {
        id: 'b',
        text: 'dev-k3s uses Flannel, which stores NetworkPolicy objects but never enforces them. Calico in stage does.',
        explanation:
          'Correct. The API server accepts the object in both clusters, but only an enforcing CNI turns it into packet filtering. dev could not fail this test.',
      },
      {
        id: 'c',
        text: 'ArgoCD applied the policy only to stage.',
        explanation: 'No. kubectl get networkpolicy shows the same policy in both clusters.',
      },
      {
        id: 'd',
        text: 'The memory overcommit in stage slowed auth-core until connections timed out.',
        explanation:
          'No. auth-core pods were healthy. The connections were dropped by policy before reaching them.',
      },
    ],
    hints: {
      l1: 'Which component actually filters packets in a cluster?',
      l2: 'The API server stores NetworkPolicy objects. Something else has to implement them.',
      l3: {
        text: 'Compare the CNI on each map node: dev is Flannel, stage is Calico.',
        why: 'Only an enforcing CNI turns policy objects into drop rules.',
      },
    },
  },
  postmortem: {
    rootCause:
      'A default-deny ingress policy for auth-core was validated on dev-k3s, whose Flannel CNI does not enforce NetworkPolicy. Promoted to stage (Calico), it dropped all pulse-api → auth-core traffic.',
    contributing: [
      'media-worker in stage requested 256Mi but used about 1.4Gi, so the nodes were overcommitted and the kernel OOM-killed containers.',
      'Limits were raised instead of requests, which hid the problem from the scheduler.',
      'There was no connectivity test in a cluster with an enforcing CNI before promotion.',
    ],
    lessons: [
      'Test NetworkPolicies in a cluster whose CNI enforces them, or run an enforcing CNI in dev.',
      'Default-deny needs explicit allow rules for every legitimate caller.',
      'Set memory requests near real usage. Limits protect a node from one container; requests protect the node from the scheduler.',
    ],
    creditActions: [
      {
        label: 'Compared dev and stage connectivity with curl',
        match: (e) => /kubectl --context=dev exec .*curl/.test(e.raw ?? ''),
      },
    ],
  },
  solutionScript: [
    'kubectl --context=stage get networkpolicy',
    'kubectl --context=dev exec deploy/pulse-api -- curl -s -m 5 http://auth-core:8443/healthz',
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: valuesPath('auth-core', 'stage'), content: authFix, message: 'fix(auth-core): allow pulse-api and realtime-hub in stage' })}`,
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: valuesPath('media-worker', 'stage'), content: mediaFix, message: 'fix(media-worker): requests match real usage in stage' })}`,
    'tick 10',
  ],
};
