/** Mission 7: Drift & Secret Audit (Ansible reconcile, Secret rotation, plaintext webhook in values). */
import { lastRun } from '../../sim/controllers/jobs';
import { reconcileVm } from '../../sim/controllers/vm';
import { credentialFailShare } from '../../sim/metrics';
import { baselineJobs, WEBHOOK_URL } from '../../sim/world/baseline';
import { systemCommit } from '../../sim/world/gitOps';
import {
  ANSIBLE_HOST_VARS_PATH,
  BASELINE_UFW,
  jobsValuesPath,
  OBS_VM,
  parseHostVars,
  parseJobsValues,
  renderHostVars,
  renderJobsValues,
  ufwAllows,
} from '../../sim/world/opsConfig';
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';
import { committedContents, gitFile, payload } from './helpers';

export const M7_ROTATED_TOKEN = 'whk_FAKE_rotated_0002';
const STAGE_NODE_IP = '10.50.2.11';
/** Patch body for the rotated token (built here so the token never sits in a quoted literal). */
const SECRET_PATCH = JSON.stringify({ stringData: { token: M7_ROTATED_TOKEN } });
const JOBS_PATH = jobsValuesPath('prod');

const plaintextJobs = (() => {
  const v = baselineJobs();
  const d = v.cronJobs['notify-digest'];
  if (d) {
    delete d.webhookSecretRef;
    d.webhookUrl = WEBHOOK_URL;
  }
  return renderJobsValues('prod', v);
})();
const fixedJobs = renderJobsValues('prod', baselineJobs());

export const m7: MissionDef<World, ActionLogEntry> = {
  id: 'm7-drift-audit',
  number: 7,
  title: 'Drift & Secret Audit',
  pillars: ['gitops', 'edge', 'data'],
  briefing: {
    situation: `The push provider rotated the notify-svc webhook token overnight; the new value is in the ops vault ticket: ${M7_ROTATED_TOKEN}. During last week's outage someone pasted the digest webhook URL straight into values.yaml. And stage telemetry vanished an hour ago, right after someone tidied the Obs-VM Ansible rules. An engineer already tried "sudo ufw allow" on the VM yesterday; it worked, then broke again.`,
    impact:
      'Prod push notifications fail with 401s, a webhook URL with its credential sits in git history for anyone with repo access, and stage has no metrics or traces.',
    pages: [
      'ALERT notify-svc-prod: push-gateway 401 rate 100%',
      'AUDIT secret-scan: plaintext webhook in apps/platform-jobs/prod/values.yaml',
      'ALERT otel: no data from stage for 1h',
    ],
  },
  parMttrSec: 540,
  faults: [],
  setup(w) {
    w.external['push-gateway'] = {
      env: 'prod',
      secretName: 'notify-webhook',
      key: 'token',
      accepts: M7_ROTATED_TOKEN,
    };
    systemCommit(
      w,
      { [JOBS_PATH]: plaintextJobs },
      'hotfix(notify-digest): inline webhook url while the secret was broken',
      'oncall-bot <oncall@dev.pulsegrid.sim>',
    );
    systemCommit(
      w,
      {
        [ANSIBLE_HOST_VARS_PATH]: renderHostVars(
          BASELINE_UFW.filter((r) => r.from !== '10.50.2.0/24'),
        ),
      },
      'chore(ansible): tidy obs-vm-01 ufw rules',
      'platform-team <platform@dev.pulsegrid.sim>',
    );
    reconcileVm(w, OBS_VM);
  },
  objectives: [
    {
      id: 'secret',
      label: 'notify-svc pods run with the rotated token and push errors are under 1%',
      check: (w) => {
        const c = w.clusters.prod;
        const wl = c.workloads['notify-svc'];
        return (
          c.secrets['notify-webhook']?.data['token'] === M7_ROTATED_TOKEN &&
          credentialFailShare(w, 'prod', wl) === 0 &&
          w.metrics.services.prod['notify-svc'].errorRate < 0.01 &&
          wl.pods.every((p) => p.ready)
        );
      },
      hints: {
        l1: 'The provider changed the token. Where does notify-svc get it, and when does it read it?',
        l2: 'The token lives in the Kubernetes Secret notify-webhook, outside git, and notify-svc reads it as an environment variable when each container starts. Updating the Secret does not change env vars of running pods.',
        l3: {
          text: 'Patch the Secret with the new token, then restart the Deployment so new pods read it.',
          command: `kubectl --context=prod patch secret notify-webhook -p '${SECRET_PATCH}'`,
          why: 'Then `kubectl --context=prod rollout restart deploy/notify-svc`. The restart replaces every pod, and each new container reads the current Secret value at start.',
        },
      },
    },
    {
      id: 'no-plaintext',
      label:
        'notify-digest reads its webhook from the Secret (no plaintext URL in git) and its last run succeeded',
      check: (w) => {
        const text = gitFile(w, JOBS_PATH);
        const r = text ? parseJobsValues(text) : undefined;
        const spec = r?.ok ? r.value.cronJobs['notify-digest'] : undefined;
        const cj = w.clusters.prod.cronJobs['notify-digest'];
        const run = cj ? lastRun(cj) : undefined;
        return (
          !!spec &&
          spec.webhookUrl === undefined &&
          spec.webhookSecretRef?.name === 'notify-webhook' &&
          spec.webhookSecretRef.key === 'url' &&
          run?.status === 'Succeeded' &&
          run.log.some((l) => l.includes('from secret'))
        );
      },
      hints: {
        l1: 'Open apps/platform-jobs/prod/values.yaml in the Config tab and look at notify-digest.',
        l2: 'Anything in git is readable by everyone with repo access, forever, through history. Charts should reference a Secret by name and key, so the value never enters git.',
        l3: {
          text: 'Replace webhookUrl with webhookSecretRef: { name: notify-webhook, key: url }, Commit & Push, then run the job once.',
          command: 'kubectl --context=prod create job digest-check --from=cronjob/notify-digest',
          why: 'The job now reads the URL from the Secret at start. The manual run proves it works without waiting for 08:00. Rotate the old URL at the provider too: it is still in git history.',
        },
      },
    },
    {
      id: 'stage-otlp',
      label:
        'stage can send OTLP to the Obs-VM, and the rule is in Ansible (so it survives the next reconcile)',
      check: (w) => {
        const vm = w.vms[OBS_VM];
        const text = gitFile(w, ANSIBLE_HOST_VARS_PATH);
        const r = text ? parseHostVars(text) : undefined;
        return (
          !!vm &&
          ufwAllows(vm.ufw, 4317, STAGE_NODE_IP) &&
          !!r?.ok &&
          ufwAllows(r.value.ufw, 4317, STAGE_NODE_IP) &&
          w.metrics.obs.blockedExportEnvs.length === 0
        );
      },
      hints: {
        l1: 'Read the reconcile log on the Obs-VM. What happened to UFW an hour ago?',
        l2: 'reconcile.sh runs Ansible every hour and resets UFW to the rules in git. A hand-made `ufw allow` is drift: it lasts until the next run. The fix has to be in the desired state.',
        l3: {
          text: `Add { port: 4317, proto: tcp, from: 10.50.2.0/24 } to ufw_rules in ${ANSIBLE_HOST_VARS_PATH}, Commit & Push, then run the reconcile.`,
          command: 'tsh ssh obs-vm-01 -- sudo systemctl start ansible-reconcile',
          why: 'Starting the service runs the playbook now. UFW is rebuilt from git, which now includes the stage subnet, and every future run keeps it.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'manual-ufw',
      label: 'Edited the firewall by hand on the VM',
      why: 'The reconcile loop removes any rule that is not in git within the hour. The incident comes back and the next engineer has no record of why.',
      detect: (log) => log.some((e) => e.type === 'vm/ufwAllow'),
    },
    {
      id: 'stopped-reconcile',
      label: 'Stopped the Ansible reconcile loop',
      why: 'Turning off configuration management hides drift instead of fixing it, and the VM silently diverges from git.',
      detect: (log) =>
        log.some(
          (e) =>
            e.type === 'vm/reconcile' &&
            (payload(e)['op'] === 'stop' || payload(e)['op'] === 'disable'),
        ),
    },
    {
      id: 'secret-in-git',
      label: 'Committed a credential to git',
      why: 'Git history keeps it forever. Reference the Secret by name and key instead.',
      detect: (log) =>
        log.some((e) =>
          committedContents(e).some(
            (c) => c.content.includes('whk_FAKE') || /webhookUrl:\s*\S*hooks\./.test(c.content),
          ),
        ),
    },
  ],
  checkpoint: {
    prompt: 'Why did the firewall rule added with "sudo ufw allow" disappear about an hour later?',
    correctId: 'c',
    options: [
      {
        id: 'a',
        text: 'UFW rules are not persistent across reboots.',
        explanation: 'UFW persists rules. The VM did not reboot; the rule was removed on purpose.',
      },
      {
        id: 'b',
        text: 'The cloud security group overrode the host firewall.',
        explanation:
          'Security groups and UFW are separate layers. Neither deletes the other’s rules.',
      },
      {
        id: 'c',
        text: 'reconcile.sh applies the Ansible host vars from git every hour and resets UFW to exactly that list, so any rule not in git is removed.',
        explanation:
          'Correct. Like ArgoCD selfHeal for Kubernetes, the reconcile loop makes the host match git. Durable changes go in git.',
      },
      {
        id: 'd',
        text: 'The rule expired because Teleport sessions are short-lived.',
        explanation: 'Short-lived certificates end your session, not the changes you made in it.',
      },
    ],
    hints: {
      l1: 'What runs on the VM every hour?',
      l2: 'Configuration management converges the host to a desired state.',
      l3: {
        text: 'Read /var/log/ansible/reconcile.log.',
        why: 'It logs "removed rules not in git".',
      },
    },
  },
  postmortem: {
    rootCause:
      'Three drifts between the desired state and reality: the push token was rotated at the provider but not in the Kubernetes Secret, a webhook URL was pasted into git during an outage, and a cleanup commit dropped the stage OTLP rule from the Ansible host vars.',
    contributing: [
      'Pods read the token as an env var at start, so even a patched Secret needs a rollout restart.',
      'An earlier hand-made UFW rule hid the missing git rule until reconcile removed it.',
      'No secret scanning ran on the GitOps repo before merge.',
    ],
    lessons: [
      'Secrets from env vars need a restart after rotation (or mount them as files and reload).',
      'Charts reference Secrets by name and key; values never go into git.',
      'On reconciled hosts, the fix goes in git. Hand edits are temporary by design.',
    ],
    creditActions: [
      {
        label: 'Read the reconcile log before changing the firewall',
        match: (e) => /reconcile\.log|status ansible-reconcile/.test(e.raw ?? ''),
      },
    ],
  },
  solutionScript: [
    'tsh login --proxy=teleport.dev.pulsegrid.sim',
    'tsh ssh obs-vm-01 -- tail -n 20 /var/log/ansible/reconcile.log',
    `kubectl --context=prod patch secret notify-webhook -p '${SECRET_PATCH}'`,
    'kubectl --context=prod rollout restart deploy/notify-svc',
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: JOBS_PATH, content: fixedJobs, message: 'fix(notify-digest): read the webhook from the notify-webhook Secret' })}`,
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: ANSIBLE_HOST_VARS_PATH, content: renderHostVars(BASELINE_UFW), message: 'fix(ansible): allow OTLP from stage on obs-vm-01' })}`,
    'tsh ssh obs-vm-01 -- sudo systemctl start ansible-reconcile',
    'tick 2',
    'kubectl --context=prod create job digest-check --from=cronjob/notify-digest',
    'tick 3',
  ],
};
