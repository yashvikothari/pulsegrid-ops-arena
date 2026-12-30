import type { Mission } from '../../src/data/missions';
import { servingPods } from '../../src/sim/controllers/kube';
import { baselineValues } from '../../src/sim/world/baseline';
import { renderValues, valuesPath } from '../../src/sim/world/values';
import type { HintSet } from '../../src/types/content';

const hints: HintSet = {
  l1: 'Where does the replica count come from?',
  l2: 'ArgoCD reconciles the cluster from git, so the count lives in values.yaml.',
  l3: {
    text: 'Set replicaCount: 3 in apps/pulse-web/stage/values.yaml and push.',
    command: 'argocd app get pulse-web-stage',
    why: 'A git change is the desired state, so selfHeal keeps it.',
  },
};

export const FIXTURE_PATH = valuesPath('pulse-web', 'stage');
export const FIXTURE_FIX = renderValues('pulse-web', 'stage', {
  ...baselineValues('pulse-web', 'stage'),
  replicaCount: 3,
});

/** A tiny mission used to test the framework before the real missions exist. */
export const FIXTURE_MISSION: Mission = {
  id: 'fixture-scale',
  number: 1,
  title: 'Fixture: scale stage pulse-web',
  pillars: ['gitops'],
  briefing: {
    situation: 'Stage needs a third pulse-web replica.',
    impact: 'Load tests are queueing.',
    pages: ['PAGE fixture: pulse-web stage saturated'],
  },
  parMttrSec: 60,
  faults: [],
  setup: (w) => {
    w.traffic.crawler.active = false;
  },
  objectives: [
    {
      id: 'replicas',
      label: 'stage pulse-web runs 3 ready replicas',
      check: (w) => {
        const wl = w.clusters.stage.workloads['pulse-web'];
        return wl.replicas === 3 && servingPods(wl).length >= 3;
      },
      hints,
    },
  ],
  antiPatterns: [
    {
      id: 'imperative-scale',
      label: 'Scaled with kubectl',
      why: 'selfHeal reverts imperative changes on the next tick.',
      detect: (log) => log.some((e) => e.type === 'kube/scale'),
    },
  ],
  checkpoint: {
    prompt: 'Why did the git change stick?',
    correctId: 'git',
    options: [
      {
        id: 'git',
        text: 'Git is the desired state ArgoCD reconciles to',
        explanation: 'Correct: the controller makes live match git.',
      },
      {
        id: 'luck',
        text: 'The pods happened to stay up',
        explanation: 'No: selfHeal would have reverted a manual change.',
      },
    ],
    hints,
  },
  postmortem: {
    rootCause: 'The replica count is owned by git.',
    contributing: ['Load test traffic'],
    lessons: ['Change values.yaml, not the live object.'],
    creditActions: [
      { label: 'Fixed it through git', match: (e) => e.type === 'git/commitAndPush' },
    ],
  },
  solutionScript: [
    'argocd app get pulse-web-stage',
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: FIXTURE_PATH, content: FIXTURE_FIX, message: 'scale stage pulse-web to 3' })}`,
  ],
};
