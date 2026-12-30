/** Mission 1: GitOps selfHeal rollback trap + stuck Blue-Green rollout (R17, design §12). */
import { ensureReplicaSet, readyPods } from '../../sim/controllers/kube';
import { baselineValues } from '../../sim/world/baseline';
import { systemCommit } from '../../sim/world/gitOps';
import { servingTag } from '../../sim/world/selectors';
import type { ActionLogEntry, World } from '../../sim/world/types';
import { renderValues, valuesPath } from '../../sim/world/values';
import type { MissionDef } from '../../types/content';
import { gitValues, payload, targets } from './helpers';

export const M1_BAD_SHA = 'a1f9c2e';
const IMPERATIVE = new Set(['kube/setImage', 'kube/rolloutUndo', 'kube/patchResources']);

export const m1: MissionDef<World, ActionLogEntry> = {
  id: 'm1-selfheal-trap',
  number: 1,
  title: 'GitOps selfHeal Rollback Trap',
  pillars: ['gitops', 'k8s'],
  briefing: {
    situation:
      'CI bumped prod pulse-api to v2.4.1 twenty minutes ago and someone promoted the Blue-Green rollout. The feed endpoint now throws errors for some users. ArgoCD manages prod with auto-sync and selfHeal on.',
    impact:
      'About 8% of pulse-api requests fail with HTTP 500. The SLO error budget is burning far above the fast-burn line.',
    pages: [
      'PAGE pulse-api-prod: 5xx ratio 2.4% > 0.5% for 5m',
      'PAGE slo/pulse-web: burn rate 24x (fast burn)',
    ],
  },
  parMttrSec: 360,
  faults: [],
  setup(w) {
    const path = valuesPath('pulse-api', 'prod');
    const v = baselineValues('pulse-api', 'prod');
    v.image.tag = 'v2.4.1';
    const sha = systemCommit(
      w,
      { [path]: renderValues('pulse-api', 'prod', v) },
      'ci: bump pulse-api prod to v2.4.1',
      'ci-bot <ci@dev.pulsegrid.sim>',
      M1_BAD_SHA,
    );
    // v2.4.1 is already live: the rollout was promoted before the page fired.
    const wl = w.clusters.prod.workloads['pulse-api'];
    wl.profile.tagErrorRates['v2.4.1'] = 0.08;
    const oldRs = wl.currentRs;
    wl.tag = 'v2.4.1';
    wl.currentRs = ensureReplicaSet(wl, w.tick - 600);
    if (wl.rollout) wl.rollout.activeRs = wl.currentRs;
    for (const p of wl.pods) {
      p.name = p.name.replace(oldRs, wl.currentRs);
      p.rsHash = wl.currentRs;
      p.tag = 'v2.4.1';
    }
    const app = w.argo.apps['pulse-api-prod'];
    if (app) {
      app.syncedRevision = sha;
      app.history.push({ id: app.history.length + 1, revision: sha, tick: w.tick - 600 });
    }
  },
  objectives: [
    {
      id: 'git-tag',
      label: 'git and the live Rollout both say pulse-api v2.4.0 in prod',
      check: (w) =>
        gitValues(w, 'pulse-api', 'prod')?.image.tag === 'v2.4.0' &&
        w.clusters.prod.workloads['pulse-api'].tag === 'v2.4.0',
      hints: {
        l1: 'Something keeps putting v2.4.1 back. Look at what ArgoCD thinks the desired state is.',
        l2: 'With selfHeal on, ArgoCD compares the cluster to git every reconcile and reverts any difference. The only rollback that sticks is one that changes git.',
        l3: {
          text: `Find the bump commit, revert it, and push: git log --oneline, then git revert ${M1_BAD_SHA}, then git push.`,
          command: `git revert ${M1_BAD_SHA}`,
          why: 'A revert commit puts tag v2.4.0 back in values.yaml. After the push, ArgoCD syncs that revision and selfHeal now defends v2.4.0 instead of v2.4.1.',
        },
      },
    },
    {
      id: 'rollout-active',
      label: 'the Rollout is Healthy with the active service on the v2.4.0 ReplicaSet',
      check: (w) => {
        const wl = w.clusters.prod.workloads['pulse-api'];
        return (
          wl.rollout?.phase === 'Healthy' &&
          servingTag(wl) === 'v2.4.0' &&
          readyPods(wl, wl.rollout.activeRs).length >= wl.replicas
        );
      },
      hints: {
        l1: 'git says v2.4.0 now, but are users getting it? Check the rollout, not the Deployment list.',
        l2: 'Blue-Green brings the new version up as a preview next to the old one. With autoPromotionEnabled: false the rollout pauses (BlueGreenPause) until someone promotes it, so the active service still points at v2.4.1.',
        l3: {
          text: 'Inspect the rollout, then promote the preview.',
          command: 'kubectl argo rollouts promote pulse-api --context=prod',
          why: 'Promote switches the active Service selector to the preview ReplicaSet (v2.4.0) and scales down the old one. That is the deliberate human gate the manual promotion setting exists for.',
        },
      },
    },
    {
      id: 'errors',
      label: 'prod 5xx rate below 0.5%',
      check: (w) => w.metrics.env.prod.rate5xxPct < 0.5,
      hints: {
        l1: 'Watch the Grafana 5xx panel for prod while you work.',
        l2: 'The errors come from the v2.4.1 code. They stop only when no traffic reaches v2.4.1 pods, which is when the active ReplicaSet is v2.4.0.',
        l3: {
          text: 'Finish the first two objectives. The error rate falls within one tick of the promote.',
          command: 'kubectl --context=prod get pods -l app=pulse-api',
          why: 'Once the old ReplicaSet is scaled down, every pulse-api pod runs v2.4.0, which has the normal error rate.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'fought-gitops',
      label: 'Imperative rollback fought GitOps',
      why: 'kubectl changes to an ArgoCD-managed object with selfHeal on are reverted within seconds. Trying again does not change the outcome.',
      detect: (log) =>
        log.filter((e) => IMPERATIVE.has(e.type) && targets(e, 'prod', 'pulse-api')).length >= 2,
    },
    {
      id: 'disabled-selfheal',
      label: 'Disabled selfHeal in prod',
      why: 'Turning off selfHeal makes a manual fix stick, but git and the cluster now disagree. The next sync or the next engineer silently redeploys v2.4.1.',
      detect: (log) =>
        log.some(
          (e) =>
            e.type === 'argo/setPolicy' &&
            payload(e)['app'] === 'pulse-api-prod' &&
            (payload(e)['selfHeal'] === false || payload(e)['autoSync'] === false),
        ),
    },
    {
      id: 'aborted-rollout',
      label: 'Aborted the fixing rollout',
      why: 'After the revert, the preview ReplicaSet is the fix. Aborting it keeps v2.4.1 active.',
      detect: (log) =>
        log.some((e) => e.type === 'rollouts/abort' && targets(e, 'prod', 'pulse-api')),
    },
  ],
  checkpoint: {
    prompt: 'Why did a manual rollback with kubectl disappear within seconds?',
    correctId: 'c',
    options: [
      {
        id: 'a',
        text: 'The v2.4.0 image was missing from the registry, so the pods fell back to v2.4.1.',
        explanation:
          'No. v2.4.0 pods start fine once git asks for them. The image was never the problem.',
      },
      {
        id: 'b',
        text: 'Argo Rollouts always keeps the newest image tag active.',
        explanation: 'No. Rollouts happily run an older tag. It follows the template it is given.',
      },
      {
        id: 'c',
        text: 'ArgoCD treats git as the desired state, and selfHeal reconciles any live drift back to it.',
        explanation:
          'Correct. The controller loop compares live to git and corrects the difference. A rollback has to change git to stick.',
      },
      {
        id: 'd',
        text: 'The Kubernetes API rejected the change because prod is read-only.',
        explanation:
          'No. The API accepted the change. ArgoCD then overwrote it on its next reconcile.',
      },
    ],
    hints: {
      l1: 'Who else writes to the cluster besides you?',
      l2: 'Think of a thermostat: it keeps pushing the room back to the set point.',
      l3: {
        text: 'The answer is the reconciliation loop in ArgoCD.',
        why: 'selfHeal compares live state to git on every reconcile and reverts drift.',
      },
    },
  },
  postmortem: {
    rootCause:
      'pulse-api v2.4.1 shipped a nil-pointer bug in feed ranking. It reached users because the Blue-Green preview was promoted without checking its error rate.',
    contributing: [
      'Manual rollbacks with kubectl were reverted by ArgoCD selfHeal, which cost time.',
      'After the git revert, the rollout paused in BlueGreenPause and needed a manual promote.',
      'No automated analysis gate checked the preview before promotion.',
    ],
    lessons: [
      'Under GitOps, roll back by reverting the commit in git, not by editing live objects.',
      'Blue-Green with manual promotion needs a human (or an analysis run) to look at the preview before promoting.',
      'Keep selfHeal on in prod. It is what stops drift from coming back later.',
    ],
    creditActions: [
      {
        label: 'Checked ArgoCD history before acting',
        match: (e) => /^argocd app (history|get|diff) pulse-api-prod/.test(e.raw ?? ''),
      },
    ],
  },
  solutionScript: [
    'argocd app history pulse-api-prod',
    'git log --oneline -n 3',
    `git revert ${M1_BAD_SHA}`,
    'git push',
    'tick 3',
    'kubectl argo rollouts get rollout pulse-api --context=prod',
    'kubectl argo rollouts promote pulse-api --context=prod',
  ],
};
