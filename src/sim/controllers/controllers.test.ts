import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld, mutate } from '../../../tests/helpers/sim';
import { tick } from '../engine/tick';
import { baselineValues } from '../world/baseline';
import { systemCommit } from '../world/gitOps';
import { drift } from '../world/selectors';
import type { World } from '../world/types';
import { renderValues, valuesPath } from '../world/values';
import { canReach, servingPods } from './kube';

function commitValues(
  w: World,
  name: 'pulse-api' | 'auth-core' | 'media-worker',
  env: 'dev' | 'stage' | 'prod',
  patch: (v: ReturnType<typeof baselineValues>) => void,
): World {
  return mutate(w, (d) => {
    const v = baselineValues(name, env);
    patch(v);
    systemCommit(
      d,
      { [valuesPath(name, env)]: renderValues(name, env, v) },
      `test: change ${name} ${env}`,
    );
  });
}

describe('ArgoCD controller (R13.4, R13.5)', () => {
  it('selfHeal reverts an imperative change on the next tick and logs it', () => {
    let w = act(baseWorld(), { type: 'kube/scale', env: 'prod', name: 'auth-core', replicas: 1 });
    expect(drift(w, 'auth-core-prod')).toEqual([
      { field: 'replicaCount', desired: '3', live: '1' },
    ]);
    w = tick(w);
    expect(w.clusters.prod.workloads['auth-core'].replicas).toBe(3);
    expect(
      w.events.some((e) => e.reason === 'SelfHeal' && e.message.includes('replicaCount 1 → 3')),
    ).toBe(true);
  });

  it('leaves drift in place and reports OutOfSync when selfHeal is off', () => {
    let w = act(baseWorld(), { type: 'argo/setPolicy', app: 'auth-core-prod', selfHeal: false });
    w = act(w, { type: 'kube/scale', env: 'prod', name: 'auth-core', replicas: 1 });
    w = advance(w, 2);
    expect(w.clusters.prod.workloads['auth-core'].replicas).toBe(1);
    expect(w.argo.apps['auth-core-prod']?.sync).toBe('OutOfSync');
  });

  it('auto-sync starts a sync for a new revision; completion applies it', () => {
    let w = commitValues(baseWorld(), 'pulse-api', 'stage', (v) => {
      v.replicaCount = 3;
    });
    w = tick(w);
    expect(w.argo.apps['pulse-api-stage']?.sync).toBe('Syncing');
    expect(w.clusters.stage.workloads['pulse-api'].replicas).toBe(2);
    w = advance(w, 1);
    expect(w.clusters.stage.workloads['pulse-api'].replicas).toBe(3);
    expect(w.argo.apps['pulse-api-stage']?.syncedRevision).toBe(w.git.remoteHead);
  });

  it('without auto-sync a new revision only marks the app OutOfSync', () => {
    let w = act(baseWorld(), { type: 'argo/setPolicy', app: 'pulse-api-stage', autoSync: false });
    w = commitValues(w, 'pulse-api', 'stage', (v) => {
      v.replicaCount = 3;
    });
    w = advance(w, 2);
    expect(w.argo.apps['pulse-api-stage']?.sync).toBe('OutOfSync');
    expect(w.clusters.stage.workloads['pulse-api'].replicas).toBe(2);
  });

  it('commits to other apps do not resync unrelated apps', () => {
    let w = commitValues(baseWorld(), 'pulse-api', 'stage', (v) => {
      v.replicaCount = 3;
    });
    w = tick(w);
    expect(w.argo.apps['pulse-web-prod']?.sync).toBe('Synced');
    expect(w.argo.apps['pulse-web-prod']?.syncedRevision).toBe(w.git.remoteHead);
  });
});

describe('Argo Rollouts Blue-Green (R17.5, R17.6)', () => {
  const withBadRelease = () =>
    advance(
      commitValues(baseWorld(), 'pulse-api', 'prod', (v) => {
        v.image.tag = 'v2.4.1';
      }),
      4,
    );

  it('creates a preview and pauses for promotion', () => {
    const w = withBadRelease();
    const ro = w.clusters.prod.workloads['pulse-api'].rollout;
    expect(ro?.phase).toBe('Paused');
    expect(ro?.message).toBe('BlueGreenPause');
    expect(ro?.previewRs).toBeDefined();
    expect(w.argo.apps['pulse-api-prod']?.health).toBe('Suspended');
    expect(w.clusters.prod.workloads['pulse-api'].pods).toHaveLength(6);
  });

  it('promote switches the active service and scales down the old set', () => {
    let w = act(withBadRelease(), { type: 'rollouts/promote', env: 'prod', name: 'pulse-api' });
    w = advance(w, 1);
    const wl = w.clusters.prod.workloads['pulse-api'];
    expect(wl.replicaSets.find((r) => r.hash === wl.rollout?.activeRs)?.tag).toBe('v2.4.1');
    expect(wl.pods).toHaveLength(3);
    expect(w.argo.apps['pulse-api-prod']?.health).toBe('Healthy');
  });

  it('abort keeps the stable set; retry recreates the preview', () => {
    let w = act(withBadRelease(), { type: 'rollouts/abort', env: 'prod', name: 'pulse-api' });
    w = advance(w, 1);
    expect(w.clusters.prod.workloads['pulse-api'].rollout?.phase).toBe('Degraded');
    expect(w.clusters.prod.workloads['pulse-api'].pods).toHaveLength(3);
    w = act(w, { type: 'rollouts/retry', env: 'prod', name: 'pulse-api' });
    w = advance(w, 4);
    expect(w.clusters.prod.workloads['pulse-api'].rollout?.phase).toBe('Paused');
  });

  it('the active tag drives the error rate', () => {
    let w = mutate(withBadRelease(), (d) => {
      d.clusters.prod.workloads['pulse-api'].profile.tagErrorRates['v2.4.1'] = 0.08;
    });
    w = advance(w, 1);
    expect(w.metrics.services.prod['pulse-api'].errorRate).toBeLessThan(0.01);
    w = advance(act(w, { type: 'rollouts/promote', env: 'prod', name: 'pulse-api' }), 1);
    expect(w.metrics.services.prod['pulse-api'].errorRate).toBeGreaterThan(0.07);
  });
});

describe('kube controller', () => {
  it('OOM-kills a container whose usage exceeds its limit (R18.4)', () => {
    let w = act(baseWorld(), { type: 'argo/setPolicy', app: 'media-worker-dev', selfHeal: false });
    w = act(w, {
      type: 'kube/patchResources',
      env: 'dev',
      name: 'media-worker',
      resources: { memReqMi: 512, memLimMi: 1024 },
    });
    w = advance(w, 6);
    const wl = w.clusters.dev.workloads['media-worker'];
    const pod = wl.pods.find((p) => p.rsHash === wl.currentRs);
    expect(pod?.restarts).toBeGreaterThan(0);
    expect(pod?.lastTermination).toMatchObject({ reason: 'OOMKilled', exitCode: 137 });
  });

  it('node memory overcommit kills the pod furthest above its request (R18.2)', () => {
    const w = advance(
      act(baseWorld(), { type: 'fault/set', id: 'stage-mem-overcommit', on: true }),
      14,
    );
    const mw = w.clusters.stage.workloads['media-worker'];
    expect(mw.replicas).toBe(4);
    expect(mw.pods.some((p) => p.lastTermination?.reason === 'OOMKilled')).toBe(true);
    expect(
      w.events.some((e) => e.reason === 'OOMKilled' && e.message.includes('ran out of memory')),
    ).toBe(true);
  });

  it('leaves pods Pending when requests do not fit any node', () => {
    let w = act(baseWorld(), {
      type: 'argo/setPolicy',
      app: 'media-worker-stage',
      selfHeal: false,
    });
    w = act(w, { type: 'kube/scale', env: 'stage', name: 'media-worker', replicas: 6 });
    w = advance(w, 2);
    const pending = w.clusters.stage.workloads['media-worker'].pods.filter((p) => !p.node);
    expect(pending.length).toBeGreaterThan(0);
    expect(w.events.some((e) => e.reason === 'FailedScheduling')).toBe(true);
  });

  it('NetworkPolicy is ignored by Flannel and enforced by Cilium (R18.1)', () => {
    let w = commitValues(baseWorld(), 'auth-core', 'dev', (v) => {
      v.networkPolicy = { enabled: true, ingress: [] };
    });
    w = commitValues(w, 'auth-core', 'stage', (v) => {
      v.networkPolicy = { enabled: true, ingress: [] };
    });
    w = advance(w, 2);
    expect(w.clusters.dev.networkPolicies.map((p) => p.name)).toContain('auth-core-ingress');
    expect(canReach(w.clusters.dev, 'pulse-api', 'auth-core', 8443)).toBe(true);
    expect(canReach(w.clusters.stage, 'pulse-api', 'auth-core', 8443)).toBe(false);
    w = advance(w, 1);
    expect(w.metrics.services.stage['pulse-api'].errorRate).toBeGreaterThan(0.25);
    expect(w.metrics.services.dev['pulse-api'].errorRate).toBeLessThan(0.01);
  });

  it('an allow rule restores reachability while default-deny stays', () => {
    const w = advance(
      commitValues(baseWorld(), 'auth-core', 'stage', (v) => {
        v.networkPolicy = {
          enabled: true,
          ingress: [{ from: [{ app: 'pulse-api' }], ports: [8443] }],
        };
      }),
      2,
    );
    const c = w.clusters.stage;
    expect(canReach(c, 'pulse-api', 'auth-core', 8443)).toBe(true);
    expect(canReach(c, 'realtime-hub', 'auth-core', 8443)).toBe(false);
    expect(canReach(c, 'pulse-api', 'auth-core', 9999)).toBe(false);
    expect(servingPods(c.workloads['auth-core']).length).toBe(2);
  });
});
