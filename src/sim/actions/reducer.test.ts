import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld } from '../../../tests/helpers/sim';
import { fileAt, modifiedFiles } from '../world/git';
import { valuesPath } from '../world/values';
import { reduce, reduceAll } from './reducer';

const API_STAGE = valuesPath('pulse-api', 'stage');

describe('reduce (R10.9)', () => {
  it('is pure and logs successful actions with their source', () => {
    const w = baseWorld();
    const r = reduce(
      w,
      { type: 'kube/scale', env: 'stage', name: 'pulse-web', replicas: 3 },
      { source: 'cli', raw: 'kubectl scale' },
    );
    expect(r.result.ok).toBe(true);
    expect(w.clusters.stage.workloads['pulse-web'].replicas).toBe(2);
    expect(r.world.clusters.stage.workloads['pulse-web'].replicas).toBe(3);
    expect(r.world.actionLog.at(-1)).toMatchObject({
      type: 'kube/scale',
      source: 'cli',
      raw: 'kubectl scale',
    });
  });

  it('returns the original World and logs nothing when an action fails', () => {
    const w = baseWorld();
    const r = reduce(w, { type: 'kube/scale', env: 'prod', name: 'pulse-web', replicas: -1 });
    expect(r.result.ok).toBe(false);
    expect(r.world).toBe(w);
  });

  it('reduceAll stops at the first failure', () => {
    const { world, results } = reduceAll(baseWorld(), [
      { type: 'session/useContext', env: 'dev' },
      { type: 'kube/deletePod', env: 'dev', pod: 'nope' },
      { type: 'session/useContext', env: 'stage' },
    ]);
    expect(results.map((r) => r.ok)).toEqual([true, false]);
    expect(world.session.kubeContext).toBe('dev');
  });
});

describe('kube actions', () => {
  it('session/useContext', () => {
    expect(act(baseWorld(), { type: 'session/useContext', env: 'dev' }).session.kubeContext).toBe(
      'dev',
    );
  });

  it('kube/setImage creates a new ReplicaSet template', () => {
    const w = act(baseWorld(), {
      type: 'kube/setImage',
      env: 'stage',
      name: 'pulse-api',
      tag: 'v9.9.9',
    });
    const wl = w.clusters.stage.workloads['pulse-api'];
    expect(wl.tag).toBe('v9.9.9');
    expect(wl.replicaSets.find((r) => r.hash === wl.currentRs)?.tag).toBe('v9.9.9');
  });

  it('kube/patchResources validates requests ≤ limits', () => {
    const w = act(baseWorld(), {
      type: 'kube/patchResources',
      env: 'stage',
      name: 'media-worker',
      resources: { memLimMi: 3072 },
    });
    expect(w.clusters.stage.workloads['media-worker'].resources.memLimMi).toBe(3072);
    const bad = reduce(baseWorld(), {
      type: 'kube/patchResources',
      env: 'stage',
      name: 'media-worker',
      resources: { memReqMi: 9000 },
    });
    expect(bad.result.ok).toBe(false);
  });

  it('kube/rolloutUndo goes back to the previous template', () => {
    let w = act(baseWorld(), {
      type: 'kube/setImage',
      env: 'stage',
      name: 'pulse-web',
      tag: 'v4.0.0',
    });
    w = act(w, { type: 'kube/rolloutUndo', env: 'stage', name: 'pulse-web' });
    expect(w.clusters.stage.workloads['pulse-web'].tag).toBe('v3.8.2');
    expect(
      reduce(baseWorld(), { type: 'kube/rolloutUndo', env: 'stage', name: 'pulse-web' }).result.ok,
    ).toBe(false);
  });

  it('kube/deletePod and kube/deleteNetworkPolicy', () => {
    const w0 = baseWorld();
    const pod = w0.clusters.prod.workloads['auth-core'].pods[0]?.name ?? '';
    const w1 = act(w0, { type: 'kube/deletePod', env: 'prod', pod });
    expect(w1.clusters.prod.workloads['auth-core'].pods.some((p) => p.name === pod)).toBe(false);
    const w2 = act(w0, {
      type: 'kube/deleteNetworkPolicy',
      env: 'prod',
      name: 'auth-core-ingress',
    });
    expect(w2.clusters.prod.networkPolicies).toHaveLength(0);
    expect(
      reduce(w0, { type: 'kube/deleteNetworkPolicy', env: 'stage', name: 'x' }).result.ok,
    ).toBe(false);
  });
});

describe('rollouts actions', () => {
  it('promote fails without a preview; abort fails without an update', () => {
    const w = baseWorld();
    expect(reduce(w, { type: 'rollouts/promote', env: 'prod', name: 'pulse-api' }).result.ok).toBe(
      false,
    );
    expect(reduce(w, { type: 'rollouts/abort', env: 'prod', name: 'pulse-api' }).result.ok).toBe(
      false,
    );
    expect(reduce(w, { type: 'rollouts/retry', env: 'prod', name: 'pulse-api' }).result.ok).toBe(
      false,
    );
  });
});

describe('argo actions', () => {
  it('argo/setPolicy turns selfHeal off with auto-sync', () => {
    const w = act(baseWorld(), { type: 'argo/setPolicy', app: 'pulse-api-prod', autoSync: false });
    expect(w.argo.apps['pulse-api-prod']).toMatchObject({ autoSync: false, selfHeal: false });
    expect(reduce(baseWorld(), { type: 'argo/setPolicy', app: 'nope' }).result.ok).toBe(false);
  });

  it('argo/sync starts an operation and argo/syncComplete finishes it', () => {
    let w = act(baseWorld(), { type: 'argo/sync', app: 'pulse-web-stage' });
    expect(w.argo.apps['pulse-web-stage']?.sync).toBe('Syncing');
    expect(reduce(w, { type: 'argo/sync', app: 'pulse-web-stage' }).result.ok).toBe(false);
    w = act(w, { type: 'argo/syncComplete', app: 'pulse-web-stage' });
    expect(w.argo.apps['pulse-web-stage']?.sync).toBe('Synced');
    expect(w.argo.apps['pulse-web-stage']?.history).toHaveLength(2);
    expect(reduce(w, { type: 'argo/syncComplete', app: 'pulse-web-stage' }).result.ok).toBe(false);
  });
});

describe('git actions (R15.5)', () => {
  const edited = (w = baseWorld()) =>
    (fileAt(w.git, w.git.localHead, API_STAGE) ?? '').replace('replicaCount: 2', 'replicaCount: 3');

  it('git/editFile, git/discard, git/commit, git/push', () => {
    let w = act(baseWorld(), { type: 'git/editFile', path: API_STAGE, content: edited() });
    expect(modifiedFiles(w.git)).toEqual([API_STAGE]);
    expect(act(w, { type: 'git/discard', path: API_STAGE }).git.workingTree).toEqual({});
    expect(reduce(w, { type: 'git/commit', message: '  ' }).result.ok).toBe(false);
    w = act(w, { type: 'git/commit', message: 'scale stage api' });
    expect(w.git.localHead).not.toBe(w.git.remoteHead);
    expect(reduce(w, { type: 'git/commit', message: 'again' }).result).toEqual({
      ok: false,
      error: 'nothing to commit, working tree clean',
    });
    w = act(w, { type: 'git/push' });
    expect(w.git.remoteHead).toBe(w.git.localHead);
    expect(fileAt(w.git, w.git.remoteHead, API_STAGE)).toContain('replicaCount: 3');
  });

  it('git/commitAndPush (Config editor) lands on origin/main', () => {
    const w = act(baseWorld(), {
      type: 'git/commitAndPush',
      path: API_STAGE,
      content: edited(),
      message: 'scale',
    });
    expect(w.git.remoteHead).toBe(w.git.localHead);
    expect(
      reduce(w, { type: 'git/commitAndPush', path: API_STAGE, content: edited(), message: 'x' })
        .result.ok,
    ).toBe(false);
  });

  it('git/revert creates an inverse commit', () => {
    const w = act(baseWorld(), { type: 'git/revert', sha: 'c58e2d4' });
    const head = w.git.commits.find((c) => c.sha === w.git.localHead);
    expect(head?.message).toBe('Revert "ci: bump pulse-api prod to v2.4.0"');
    expect(fileAt(w.git, w.git.localHead, valuesPath('pulse-api', 'prod'))).toContain(
      'tag: v2.3.9',
    );
  });

  it('git/push is rejected when origin moved; git/pull rebases', () => {
    let w = act(baseWorld(), { type: 'git/editFile', path: API_STAGE, content: edited() });
    w = act(w, { type: 'git/commit', message: 'local change' });
    w = act(w, { type: 'fault/set', id: 'traefik-single-replica', on: true });
    const rejected = reduce(w, { type: 'git/push' });
    expect(rejected.result.ok).toBe(false);
    w = act(w, { type: 'git/pull' });
    w = act(w, { type: 'git/push' });
    expect(fileAt(w.git, w.git.remoteHead, API_STAGE)).toContain('replicaCount: 3');
    expect(fileAt(w.git, w.git.remoteHead, valuesPath('traefik', 'prod'))).toContain(
      'replicaCount: 1',
    );
  });
});

describe('edge, access, data, and fault actions', () => {
  it('edge/update and edge/wafRule', () => {
    let w = act(baseWorld(), {
      type: 'edge/update',
      patch: { cacheKeyQuery: 'all', imgproxyRule: { normalizeKey: false } },
    });
    expect(w.edge.cacheKeyQuery).toBe('all');
    expect(w.edge.imgproxyRule).toMatchObject({ enabled: true, normalizeKey: false });
    w = act(w, {
      type: 'edge/wafRule',
      id: 'sqli-generic-942',
      mode: 'block',
      addException: '/imgproxy/*',
    });
    expect(w.edge.wafRules[0]).toMatchObject({ mode: 'block', pathExceptions: ['/imgproxy/*'] });
    w = act(w, { type: 'edge/wafRule', id: 'sqli-generic-942', removeException: '/imgproxy/*' });
    expect(w.edge.wafRules[0]?.pathExceptions).toEqual([]);
    expect(reduce(w, { type: 'edge/wafRule', id: 'nope' }).result.ok).toBe(false);
    expect(
      reduce(w, { type: 'edge/wafRule', id: 'xss-941', addException: 'imgproxy' }).result.ok,
    ).toBe(false);
  });

  it('tsh login, db login, logout', () => {
    expect(reduce(baseWorld(), { type: 'tsh/dbLogin', db: 'pg-prod' }).result.ok).toBe(false);
    let w = act(baseWorld(), { type: 'tsh/login' });
    expect(w.session.tshLoggedIn).toBe(true);
    expect(w.session.tshExpiresTick).toBe(w.tick + 360);
    w = act(w, { type: 'tsh/dbLogin', db: 'pg-prod' });
    expect(w.session.tshDb).toBe('pg-prod');
    w = act(w, { type: 'tsh/logout' });
    expect(w.session).toMatchObject({ tshLoggedIn: false, tshDb: null });
  });

  it('db/vacuum clears dead tuples', () => {
    const w = act(baseWorld(), { type: 'db/vacuum', table: 'posts' });
    expect(w.data.postgres.tables.find((t) => t.name === 'posts')?.deadTup).toBe(0);
    expect(reduce(baseWorld(), { type: 'db/vacuum', table: 'nope' }).result.ok).toBe(false);
  });

  it('s3/rm adds a delete marker on versioned buckets and deletes on unversioned ones', () => {
    let w = act(baseWorld(), {
      type: 's3/rm',
      bucket: 'pulsegrid-media-prod',
      key: 'originals/',
      recursive: true,
    });
    const hero = w.data.s3['pulsegrid-media-prod'].objects['originals/hero.jpg'];
    expect(hero?.[0]?.isDeleteMarker).toBe(true);
    expect(hero).toHaveLength(2);
    w = act(w, {
      type: 's3/deleteVersion',
      bucket: 'pulsegrid-media-prod',
      key: 'originals/hero.jpg',
      versionId: hero?.[0]?.versionId ?? '',
    });
    expect(
      w.data.s3['pulsegrid-media-prod'].objects['originals/hero.jpg']?.[0]?.isDeleteMarker,
    ).toBe(false);
    const s = act(baseWorld(), {
      type: 's3/rm',
      bucket: 'pulsegrid-media-stage',
      key: 'originals/hero.jpg',
    });
    expect(s.data.s3['pulsegrid-media-stage'].objects['originals/hero.jpg']).toBeUndefined();
    expect(
      reduce(baseWorld(), { type: 's3/rm', bucket: 'pulsegrid-media-prod', key: 'missing' }).result
        .ok,
    ).toBe(false);
  });

  it('s3/setVersioning cannot suspend a bucket that was never versioned', () => {
    expect(
      reduce(baseWorld(), {
        type: 's3/setVersioning',
        bucket: 'pulsegrid-media-stage',
        status: 'Suspended',
      }).result.ok,
    ).toBe(false);
    expect(
      act(baseWorld(), {
        type: 's3/setVersioning',
        bucket: 'pulsegrid-media-stage',
        status: 'Enabled',
      }).data.s3['pulsegrid-media-stage'].versioning,
    ).toBe('Enabled');
  });

  it('fault/set injects once and reverts', () => {
    let w = act(baseWorld(), { type: 'fault/set', id: 'nat-gateway-detached', on: true });
    w = act(w, { type: 'fault/set', id: 'nat-gateway-detached', on: true });
    expect(w.network.natAttached).toBe(false);
    expect(Object.keys(w.faults)).toEqual(['nat-gateway-detached']);
    w = act(w, { type: 'fault/set', id: 'nat-gateway-detached', on: false });
    expect(w.network.natAttached).toBe(true);
    expect(w.faults).toEqual({});
  });

  it('keeps the action log bounded', () => {
    let w = baseWorld();
    for (let i = 0; i < 320; i++)
      w = act(w, { type: 'session/useContext', env: i % 2 ? 'dev' : 'prod' });
    w = advance(w);
    expect(w.actionLog.length).toBeLessThanOrEqual(300);
  });
});
