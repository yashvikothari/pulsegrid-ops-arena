import { describe, expect, it } from 'vitest';
import { getMission, listMissions, type Mission } from '../src/data/missions';
import { M1_BAD_SHA } from '../src/data/missions/m1-selfheal-trap';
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
  it('registers Missions 1–3 with complete hints and checkpoints', () => {
    expect(listMissions().map((m) => m.id)).toEqual([
      'm1-selfheal-trap',
      'm2-cni-split',
      'm3-cdn-storm',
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
