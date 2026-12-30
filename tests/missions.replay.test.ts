import { describe, expect, it } from 'vitest';
import { getMission, listMissions, type Mission } from '../src/data/missions';
import { M1_BAD_SHA } from '../src/data/missions/m1-selfheal-trap';
import { M4_LIVE_PVC, M4_ORPHANS } from '../src/data/missions/m4-storage-bill';
import { NOISY } from '../src/data/missions/m6-missing-slo';
import { M7_ROTATED_TOKEN } from '../src/data/missions/m7-drift-audit';
import { lastRun } from '../src/sim/controllers/jobs';
import {
  ANSIBLE_HOST_VARS_PATH,
  BASELINE_UFW,
  PROMETHEUS_PATH,
  renderHostVars,
  renderPrometheus,
} from '../src/sim/world/opsConfig';
import { runScript } from '../src/sim/mission/replay';
import { createMissionWorld } from '../src/sim/mission/setup';
import { validateHintSet, validateQuiz } from '../src/data/validate';
import { valuesPath } from '../src/sim/world/values';

const mission = (id: string): Mission => {
  const m = getMission(id);
  if (!m) throw new Error(`missing ${id}`);
  return m;
};

describe('mission catalogue (R16.1)', () => {
  it('registers Missions 1–7 with complete hints and checkpoints', () => {
    expect(listMissions().map((m) => m.id)).toEqual([
      'm1-selfheal-trap',
      'm2-cni-split',
      'm3-cdn-storm',
      'm4-storage-bill',
      'm5-bloat-hunt',
      'm6-missing-slo',
      'm7-drift-audit',
    ]);
    for (const m of listMissions()) {
      expect(m.objectives.flatMap((o) => validateHintSet(o.hints, `${m.id}/${o.id}`))).toEqual([]);
      expect(validateQuiz(m.checkpoint, `${m.id} checkpoint`)).toEqual([]);
      expect(m.checkpoint.options).toHaveLength(4);
      expect(m.antiPatterns.length).toBeGreaterThanOrEqual(2);
    }
  });

  for (const m of listMissions()) {
    it(`${m.id}: the incident is visible and no objective passes at the briefing`, () => {
      const { world } = createMissionWorld(m, 99);
      expect(m.objectives.filter((o) => o.check(world)).map((o) => o.id)).not.toEqual(
        m.objectives.map((o) => o.id),
      );
      expect(m.objectives.some((o) => !o.check(world))).toBe(true);
    });

    for (const seed of [1, 77]) {
      it(`${m.id}: the solution script reaches rank S (seed ${seed}) (R22.4)`, () => {
        const r = runScript(m, m.solutionScript, { seed, settleTicks: 30 });
        expect(r.world.mission?.status).toBe('complete');
        expect(r.postmortem?.antiPatternsCommitted).toEqual([]);
        expect(r.postmortem?.rank).toBe('S');
        expect(r.postmortem?.mttrSec).toBeLessThanOrEqual(m.parMttrSec);
      });
    }
  }
});

describe('Mission 1: selfHeal trap (R17)', () => {
  const m = mission('m1-selfheal-trap');

  it('starts with v2.4.1 live and erroring', () => {
    const { world } = createMissionWorld(m, 5);
    expect(world.clusters.prod.workloads['pulse-api'].tag).toBe('v2.4.1');
    expect(world.metrics.env.prod.rate5xxPct).toBeGreaterThan(1);
    expect(world.argo.apps['pulse-api-prod']?.sync).toBe('Synced');
  });

  it('two imperative rollbacks are reverted and flagged', () => {
    const r = runScript(m, [
      'kubectl argo rollouts undo pulse-api --context=prod',
      'kubectl argo rollouts undo pulse-api --context=prod',
      ...m.solutionScript,
    ]);
    expect(
      r.world.events.some(
        (e) => e.reason === 'SelfHeal' && e.message.includes('image.tag v2.4.0 → v2.4.1'),
      ),
    ).toBe(true);
    expect(r.postmortem?.antiPatternsCommitted.map((a) => a.label)).toContain(
      'Imperative rollback fought GitOps',
    );
  });

  it('turning selfHeal off is flagged', () => {
    const r = runScript(m, [
      'argocd app set pulse-api-prod --self-heal=false',
      ...m.solutionScript,
    ]);
    expect(r.postmortem?.antiPatternsCommitted.map((a) => a.label)).toContain(
      'Disabled selfHeal in prod',
    );
  });

  it('after the revert the rollout waits in BlueGreenPause until promoted', () => {
    const r = runScript(
      m,
      ['git log --oneline', `git revert ${M1_BAD_SHA}`, 'git push', 'tick 4'],
      { settleTicks: 0 },
    );
    const ro = r.world.clusters.prod.workloads['pulse-api'].rollout;
    expect(ro?.phase).toBe('Paused');
    expect(ro?.message).toBe('BlueGreenPause');
    expect(r.world.mission?.status).toBe('active');
  });

  it('credits checking ArgoCD history first', () => {
    expect(runScript(m, m.solutionScript).postmortem?.credits).toEqual([
      'Checked ArgoCD history before acting',
    ]);
  });
});

describe('Mission 2: CNI split (R18)', () => {
  const m = mission('m2-cni-split');

  it('dev curl succeeds while stage times out, and stage pods get OOMKilled', () => {
    const r = runScript(
      m,
      [
        'kubectl --context=dev exec deploy/pulse-api -- curl -s -m 5 http://auth-core:8443/healthz',
        'kubectl --context=stage exec deploy/pulse-api -- curl -s -m 5 http://auth-core:8443/healthz',
        'tick 10',
      ],
      { settleTicks: 0 },
    );
    expect(r.transcript.join('\n')).toContain('"service":"auth-core"');
    expect(r.transcript.join('\n')).toContain('curl: (28) Connection timed out');
    expect(r.world.events.some((e) => e.env === 'stage' && e.reason === 'OOMKilled')).toBe(true);
  });

  it('deleting the policy in git is flagged', () => {
    const del = {
      type: 'git/commitAndPush',
      path: valuesPath('auth-core', 'stage'),
      message: 'remove policy',
      content: '',
    };
    const base = createMissionWorld(m, 1).world;
    const text = base.git.commits.at(-1)?.changes[valuesPath('auth-core', 'stage')] ?? '';
    del.content = text.replace('enabled: true', 'enabled: false');
    const r = runScript(m, [`ui:${JSON.stringify(del)}`, ...m.solutionScript]);
    expect(r.postmortem?.antiPatternsCommitted.map((a) => a.label)).toContain(
      'Deleted the NetworkPolicy',
    );
  });

  it('raising limits without requests is flagged', () => {
    const r = runScript(m, [
      `kubectl --context=stage patch deploy/media-worker -p '{"spec":{"template":{"spec":{"containers":[{"resources":{"limits":{"memory":"3Gi"}}}]}}}}'`,
      ...m.solutionScript,
    ]);
    const labels = r.postmortem?.antiPatternsCommitted.map((a) => a.label);
    expect(labels).toContain('Raised limits without raising requests');
    expect(r.postmortem?.rank).not.toBe('S');
  });

  it('keeping 4 replicas at the right size leaves pods Pending and the objective unmet', () => {
    const script = m.solutionScript.map((l) =>
      l.includes('media-worker') ? l.replace('replicaCount: 2', 'replicaCount: 4') : l,
    );
    const r = runScript(m, script, { settleTicks: 10 });
    expect(r.world.mission?.status).toBe('active');
    expect(r.world.clusters.stage.workloads['media-worker'].pods.some((p) => p.node === null)).toBe(
      true,
    );
  });
});

describe('Mission 3: CDN storm (R19)', () => {
  const m = mission('m3-cdn-storm');

  it('starts with ~14% hit, 504s, and a slow origin', () => {
    const { world } = createMissionWorld(m, 3);
    expect(world.metrics.edge.hitPct).toBeLessThan(17);
    expect(world.metrics.edge.rate504Pct).toBeGreaterThan(1);
    expect(world.metrics.env.prod.p99Ms).toBeGreaterThan(5000);
  });

  it('scaling img-proxy before the cache fix is flagged', () => {
    const r = runScript(m, [
      'kubectl --context=prod scale deploy/img-proxy --replicas=6',
      ...m.solutionScript,
    ]);
    expect(r.postmortem?.antiPatternsCommitted.map((a) => a.label)).toContain(
      'Scaled img-proxy before fixing the cache',
    );
  });

  it('turning every WAF rule off is flagged and does not satisfy the WAF objective', () => {
    const off = ['sqli-generic-942', 'xss-941', 'login-rate-limit'].map(
      (id) => `ui:${JSON.stringify({ type: 'edge/wafRule', id, mode: 'off' })}`,
    );
    const r = runScript(
      m,
      [...off, ...m.solutionScript.filter((l) => !l.includes('edge/wafRule'))],
      { settleTicks: 10 },
    );
    expect(r.world.mission?.antiPatterns).toHaveProperty('waf-off');
    expect(r.world.mission?.status).toBe('active');
  });

  it('fixing only the cache is not enough', () => {
    const r = runScript(m, [m.solutionScript[2] ?? '', 'tick 8'], { settleTicks: 5 });
    expect(r.world.mission?.status).toBe('active');
    expect(r.world.metrics.edge.hitPct).toBeGreaterThan(85);
    expect(r.world.metrics.env.prod.traefikUtil).toBeGreaterThan(0.6);
    expect(r.world.mission?.streaks['traefik']).toBe(0);
    expect(r.world.mission?.streaks['waf']).toBe(0);
  });

  it('credits Bot management as a contributing-factor fix (R19.6)', () => {
    expect(runScript(m, m.solutionScript).postmortem?.credits).toEqual([
      'Blocked the dev crawler with Bot management (contributing factor)',
    ]);
  });
});

/** Labels of anti-patterns the runtime flagged, whether or not the mission was then won. */
const flagged = (m: Mission, lines: string[]) => {
  const ids = Object.keys(
    runScript(m, [...lines, ...m.solutionScript]).world.mission?.antiPatterns ?? {},
  );
  return m.antiPatterns.filter((a) => ids.includes(a.id)).map((a) => a.label);
};

describe('Mission 4: Phantom Storage Bill', () => {
  const m = mission('m4-storage-bill');

  it('starts with the quota monitor failing, hidden noncurrent data, and five orphan claims', () => {
    const { world } = createMissionWorld(m, 4);
    const cj = world.clusters.prod.cronJobs['bucket-quota-monitor'];
    expect(cj && lastRun(cj)?.status).toBe('Failed');
    expect(world.argo.apps['platform-jobs-prod']?.health).toBe('Degraded');
    expect(world.metrics.storage.noncurrentGb).toBeGreaterThan(2000);
    expect(world.clusters.prod.pvcs.filter((p) => p.usedBy === null)).toHaveLength(5);
    expect(world.metrics.storage.orphanGi).toBe(140);
  });

  it('credits reading the CronJob logs and listing versions', () => {
    expect(runScript(m, m.solutionScript).postmortem?.credits).toEqual([
      'Read the failing CronJob logs first',
      'Listed object versions to find the hidden data',
    ]);
  });

  it('deleting a Retain claim without handling the PV leaves Released PVs and the objective unmet', () => {
    const r = runScript(
      m,
      m.solutionScript.filter((l) => !l.includes('patch pv')),
      { settleTicks: 8 },
    );
    expect(r.world.mission?.status).toBe('active');
    expect(r.world.clusters.prod.pvs.filter((v) => v.status === 'Released')).toHaveLength(3);
  });

  it('the long path (delete claim, then PV, then cloud volume) also wins', () => {
    const retain = M4_ORPHANS.filter((o) => o.policy === 'Retain');
    const lines = [
      ...m.solutionScript.filter(
        (l) =>
          !l.includes('patch pv') &&
          !retain.some((o) => l.endsWith(`delete pvc ${o.pvc}`)) &&
          l !== 'tick 3',
      ),
      ...retain.flatMap((o, i) => [
        `kubectl --context=prod delete pvc ${o.pvc}`,
        `kubectl --context=prod delete pv ${o.pv}`,
        `aws ec2 delete-volume --volume-id vol-sim-prod-m4${i + 1}`,
      ]),
    ];
    const r = runScript(m, lines);
    expect(r.errors).toEqual([]);
    expect(r.postmortem?.rank).toBe('S');
  });

  it('traps: deleting the live v2 claim, suspending versioning', () => {
    expect(flagged(m, [`kubectl --context=prod delete pvc ${M4_LIVE_PVC}`])).toContain(
      'Deleted a PVC that a pod still mounts',
    );
    expect(
      flagged(m, [
        'aws s3api put-bucket-versioning --bucket pulsegrid-backups --versioning-configuration Status=Suspended',
      ]),
    ).toContain('Suspended versioning on the backup bucket');
  });
});

describe('Mission 5: Zero-Trust Bloat Hunt', () => {
  const m = mission('m5-bloat-hunt');

  it('blocks direct 5432 and shows dev bloated while prod is healthy', () => {
    const r = runScript(
      m,
      ['psql -h 10.50.5.20 -p 5432 -c "SELECT 1"', ...m.solutionScript.slice(0, 5)],
      { settleTicks: 0 },
    );
    const t = r.transcript.join('\n');
    expect(t).toContain('Direct port 5432 is blocked by the security group');
    const dev = t.slice(t.indexOf('-- pg-dev'), t.indexOf('-- pg-prod'));
    const prod = t.slice(t.indexOf('-- pg-prod'));
    expect(Number(/feed_events \|[^|]*\|[^|]*\|\s*([\d.]+)/.exec(dev)?.[1])).toBeGreaterThan(30);
    expect(Number(/feed_events \|[^|]*\|[^|]*\|\s*([\d.]+)/.exec(prod)?.[1])).toBeLessThan(10);
  });

  it('starts yellow with unassigned replicas', () => {
    const r = runScript(
      m,
      [
        'kubectl --context=prod exec deploy/search-idx -- curl -s http://opensearch:9200/_cluster/health',
      ],
      { settleTicks: 0 },
    );
    expect(r.transcript.join('\n')).toContain('"status": "yellow"');
  });

  it('traps: maintenance on prod, VACUUM FULL, deleting an index', () => {
    expect(flagged(m, ['tsh login', 'psql -c "VACUUM feed_events"'])).toContain(
      'Ran maintenance on healthy prod',
    );
    expect(
      flagged(m, [
        'tsh login',
        'tsh proxy db --tunnel --port 15432 pg-dev',
        'psql -h localhost -p 15432 -c "VACUUM FULL feed_events"',
      ]),
    ).toContain('Used VACUUM FULL');
    expect(
      flagged(m, [
        'kubectl --context=prod exec deploy/search-idx -- curl -s -X DELETE http://opensearch:9200/search-audit',
      ]),
    ).toContain('Deleted an OpenSearch index to make the cluster green');
  });
});

describe('Mission 6: Missing 30-Day SLO', () => {
  const m = mission('m6-missing-slo');

  it('starts with ~25 days retention, a timed-out tile, and a negative reported budget', () => {
    const { world } = createMissionWorld(m, 6);
    expect(world.metrics.obs.retentionDays).toBeGreaterThan(23);
    expect(world.metrics.obs.retentionDays).toBeLessThan(27);
    expect(world.metrics.obs.sloQuerySec).toBeGreaterThan(30);
    expect(world.metrics.slo.reportedBudgetPct).toBeLessThan(0);
    expect(world.metrics.slo.budgetRemainingPct).toBeGreaterThan(70);
  });

  it('a committed fix does nothing until Ansible applies it', () => {
    const lines = m.solutionScript.filter(
      (l) => !l.includes('systemctl start') && !l.startsWith('tick'),
    );
    const r = runScript(m, lines, { settleTicks: 0 });
    expect(r.world.tick - (r.world.vms['obs-vm-01']?.reconcile.lastRunTick ?? 0)).toBeLessThan(10);
    expect(r.world.mission?.status).toBe('active');
    expect(r.world.obs.prometheus.dropMetrics).toEqual([]);
  });

  it('traps: raising the size cap or dropping the SLO source metric', () => {
    const bigger = renderPrometheus({ timeCapDays: 180, sizeCapGb: 400 });
    expect(
      flagged(m, [
        `ui:${JSON.stringify({ type: 'git/commitAndPush', path: PROMETHEUS_PATH, content: bigger, message: 'more disk' })}`,
      ]),
    ).toContain('Raised the TSDB size cap');
    const dropAll = renderPrometheus({
      timeCapDays: 180,
      sizeCapGb: 80,
      drops: { 'otel-gateway-spanmetrics': [NOISY[1], 'traces_spanmetrics_calls_total'] },
    });
    expect(
      flagged(m, [
        `ui:${JSON.stringify({ type: 'git/commitAndPush', path: PROMETHEUS_PATH, content: dropAll, message: 'drop' })}`,
      ]),
    ).toContain('Dropped the metric the SLO is built from');
  });
});

describe('Mission 7: Drift & Secret Audit', () => {
  const m = mission('m7-drift-audit');

  it('starts with 401s, a plaintext webhook in git, and stage OTLP blocked', () => {
    const { world } = createMissionWorld(m, 7);
    expect(world.metrics.services.prod['notify-svc'].errorRate).toBeGreaterThan(0.9);
    expect(world.metrics.obs.blockedExportEnvs).toEqual(['stage']);
    expect(world.clusters.prod.cronJobs['notify-digest']?.webhookUrl).toContain(
      'hooks.dev.pulsegrid.sim',
    );
  });

  it('patching the Secret without a restart is not enough', () => {
    const r = runScript(
      m,
      [
        `kubectl --context=prod patch secret notify-webhook -p '${JSON.stringify({ stringData: { token: M7_ROTATED_TOKEN } })}'`,
        'tick 4',
      ],
      { settleTicks: 0 },
    );
    expect(r.world.metrics.services.prod['notify-svc'].errorRate).toBeGreaterThan(0.9);
  });

  it('a hand-made UFW rule works until the next reconcile, and is flagged', () => {
    const allow =
      'tsh ssh obs-vm-01 -- sudo ufw allow from 10.50.2.0/24 to any port 4317 proto tcp';
    let r = runScript(m, ['tsh login', allow], { settleTicks: 0 });
    expect(r.world.metrics.obs.blockedExportEnvs).toEqual([]);
    r = runScript(m, ['tsh login', allow, 'tick 12'], { settleTicks: 0 });
    expect(r.world.metrics.obs.blockedExportEnvs).toEqual(['stage']);
    expect(r.world.vms['obs-vm-01']?.reconcile.log.join('\n')).toContain(
      'removed rules not in git',
    );
    expect(flagged(m, ['tsh login', allow])).toContain('Edited the firewall by hand on the VM');
  });

  it('traps: stopping the reconcile loop or committing the token', () => {
    expect(
      flagged(m, [
        'tsh login',
        'tsh ssh obs-vm-01 -- sudo systemctl stop ansible-reconcile',
        'tsh ssh obs-vm-01 -- sudo systemctl enable ansible-reconcile',
      ]),
    ).toContain('Stopped the Ansible reconcile loop');
    const leaky = renderHostVars(BASELINE_UFW).replace(
      'ufw_rules:',
      `# token ${M7_ROTATED_TOKEN}\nufw_rules:`,
    );
    expect(
      flagged(m, [
        `ui:${JSON.stringify({ type: 'git/commitAndPush', path: ANSIBLE_HOST_VARS_PATH, content: leaky, message: 'oops' })}`,
      ]),
    ).toContain('Committed a credential to git');
  });
});
