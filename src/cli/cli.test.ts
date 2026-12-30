import { describe, expect, it } from 'vitest';
import { act, advance, baseWorld, mutate } from '../../tests/helpers/sim';
import { baselineValues } from '../sim/world/baseline';
import { systemCommit } from '../sim/world/gitOps';
import type { World } from '../sim/world/types';
import { renderValues, valuesPath } from '../sim/world/values';
import { complete } from './complete';
import { execute } from './execute';
import { normalizeCommand } from './normalize';
import { parseArgs } from './parse';
import { editDistance, suggest } from './suggest';
import { tokenize } from './tokenize';

const text = (w: World, cmd: string) =>
  execute(w, cmd)
    .lines.map((l) => l.text)
    .join('\n');
const tones = (w: World, cmd: string) => execute(w, cmd).lines.map((l) => l.tone ?? 'out');

describe('tokenize', () => {
  it('handles quotes, escapes, and --', () => {
    expect(tokenize(`psql -c "SELECT 1; -- x"`).tokens).toEqual(['psql', '-c', 'SELECT 1; -- x']);
    expect(tokenize(`kubectl patch deploy/x -p '{"spec":{"replicas":2}}'`).tokens).toEqual([
      'kubectl',
      'patch',
      'deploy/x',
      '-p',
      '{"spec":{"replicas":2}}',
    ]);
    expect(tokenize('echo a\\ b "c \\"d\\""').tokens).toEqual(['echo', 'a b', 'c "d"']);
    expect(tokenize('kubectl exec p -- curl x').tokens).toEqual([
      'kubectl',
      'exec',
      'p',
      '--',
      'curl',
      'x',
    ]);
    expect(tokenize('a ""').tokens).toEqual(['a', '']);
  });

  it('reports unterminated quotes', () => {
    expect(tokenize('git commit -m "oops')).toMatchObject({
      ok: false,
      error: 'unterminated double quote',
    });
    expect(text(baseWorld(), "echo 'x")).toContain('unterminated single quote');
  });
});

describe('parseArgs', () => {
  it('supports --k=v, --k v, -k v, grouped booleans, and attached values', () => {
    const p = parseArgs([
      'get',
      'pods',
      '--context=stage',
      '-n',
      'traefik',
      '-o',
      'wide',
      '--replicas',
      '3',
    ]);
    expect(p.positionals).toEqual(['get', 'pods']);
    expect(p.flags).toEqual({ context: 'stage', n: 'traefik', o: 'wide', replicas: '3' });
    expect(parseArgs(['-sI', 'https://x']).flags).toEqual({ s: true, I: true });
    expect(parseArgs(['-owide']).flags).toEqual({ o: 'wide' });
    expect(parseArgs(['-n5']).flags).toEqual({ n: '5' });
    expect(parseArgs(['--self-heal=false']).flags).toEqual({ 'self-heal': 'false' });
    expect(parseArgs(['x', '--', 'curl', '-m', '5']).rest).toEqual(['curl', '-m', '5']);
  });

  it('collects repeated flags in order', () => {
    expect(parseArgs(['-H', 'A: 1', '-H', 'B: 2']).flagList).toEqual([
      ['H', 'A: 1'],
      ['H', 'B: 2'],
    ]);
  });
});

describe('normalizeCommand (R9.3)', () => {
  it('treats equivalent spellings as the same command', () => {
    const forms = [
      'kubectl --context=stage describe pod media-worker-x',
      'kubectl describe pod media-worker-x --context stage',
      'kubectl describe pods/media-worker-x --context=stage',
      'kubectl describe po media-worker-x --context=stage -n pulsegrid',
    ];
    const n = forms.map((f) => normalizeCommand(f));
    expect(new Set(n).size).toBe(1);
    expect(
      normalizeCommand('kubectl describe pod media-worker-x', { defaultContext: 'stage' }),
    ).toBe(n[0]);
  });

  it('normalizes short flags, URLs, and SQL', () => {
    expect(normalizeCommand('curl -I pulsegrid.sim/imgproxy/a.jpg')).toBe(
      normalizeCommand('curl --head https://pulsegrid.sim/imgproxy/a.jpg'),
    );
    expect(normalizeCommand('psql -c "SELECT  relname FROM pg_stat_user_tables;"')).toBe(
      normalizeCommand("psql --command='select relname from pg_stat_user_tables'"),
    );
    expect(normalizeCommand('kubectl top pod -l app=pulse-api --context=prod')).toBe(
      normalizeCommand('kubectl --context prod top pods --selector=app=pulse-api'),
    );
    expect(normalizeCommand('')).toBe('');
  });
});

describe('suggest (R12.4)', () => {
  it('finds close matches within distance 2', () => {
    expect(editDistance('kubectl', 'kubeclt')).toBe(1);
    expect(suggest('kubeclt', ['kubectl', 'git'])).toBe('kubectl');
    expect(suggest('argcd', ['argocd'])).toBe('argocd');
    expect(suggest('zzzzzz', ['kubectl'])).toBeUndefined();
  });

  it('is used for unknown commands and subcommands', () => {
    expect(text(baseWorld(), 'kubeclt get pods')).toBe(
      'command not found: kubeclt\nDid you mean "kubectl"?',
    );
    expect(text(baseWorld(), 'kubectl gte pods')).toContain('Did you mean this?\n\tget');
    expect(text(baseWorld(), 'git stauts')).toContain('status');
    expect(text(baseWorld(), 'helm upgrade x')).toContain('not simulated');
  });
});

describe('complete (R12.3)', () => {
  const w = baseWorld();
  it('completes command names', () => {
    expect(complete(w, 'kub').line).toBe('kubectl ');
    expect(complete(w, '').options).toEqual(
      expect.arrayContaining(['kubectl', 'argocd', 'git', 'help']),
    );
  });

  it('completes subcommands, resource types, and live names', () => {
    expect(complete(w, 'kubectl desc').line).toBe('kubectl describe ');
    expect(complete(w, 'kubectl get netp').line).toBe('kubectl get netpol ');
    expect(complete(w, 'argocd app get pulse-api-p').line).toBe('argocd app get pulse-api-prod ');
    const pods = complete(w, 'kubectl --context=stage logs media-worker-');
    expect(pods.options.length).toBe(2);
    expect(pods.line.startsWith('kubectl --context=stage logs media-worker-')).toBe(true);
    expect(complete(w, 'kubectl argo rollouts promote pu').line).toBe(
      'kubectl argo rollouts promote pulse-api ',
    );
    expect(complete(w, 'git revert c58').line).toBe('git revert c58e2d4 ');
    expect(complete(w, 'aws s3 ls s3://pulsegrid-b').line).toBe(
      'aws s3 ls s3://pulsegrid-backups/',
    );
  });

  it('completes flags and flag values', () => {
    expect(complete(w, 'kubectl --context=st').line).toBe('kubectl --context=stage ');
    expect(complete(w, 'kubectl get pods -n ').options).toEqual([
      'pulsegrid',
      'traefik',
      'kube-system',
    ]);
    expect(complete(w, 'aws s3api get-bucket-versioning --bucket pulsegrid-media-s').line).toBe(
      'aws s3api get-bucket-versioning --bucket pulsegrid-media-stage ',
    );
  });

  it('returns no options when nothing matches', () => {
    expect(complete(w, 'kubectl get pods zzz')).toEqual({
      line: 'kubectl get pods zzz',
      options: [],
    });
  });
});

describe('kubectl', () => {
  it('get pods, deploy, nodes, svc, netpol, pvc, pdb', () => {
    const w = baseWorld();
    const pods = text(w, 'kubectl --context=prod get pods -l app=auth-core');
    expect(pods.split('\n')[0]).toMatch(/^NAME\s+READY\s+STATUS\s+RESTARTS\s+AGE$/);
    expect(pods.split('\n')).toHaveLength(4);
    expect(text(w, 'kubectl get deploy --context=prod')).not.toContain('pulse-api ');
    expect(text(w, 'kubectl get rollouts --context=prod')).toContain('pulse-api');
    expect(text(w, 'kubectl get nodes --context=dev')).toContain('v1.30.4+k3s1');
    expect(text(w, 'kubectl get svc -n traefik')).toContain('LoadBalancer');
    expect(text(w, 'kubectl get netpol --context=prod')).toContain('auth-core-ingress');
    expect(text(w, 'kubectl get pvc')).toContain('gp3-retain');
    expect(text(w, 'kubectl get pdb')).toContain('pulse-api-pdb');
    expect(text(w, 'kubectl get frobs')).toContain(`doesn't have a resource type "frobs"`);
    expect(text(w, 'kubectl --context=qa get pods')).toContain('context "qa" does not exist');
  });

  it('explains that prod pulse-api is a Rollout, not a Deployment', () => {
    const out = text(
      baseWorld(),
      'kubectl --context=prod set image deploy/pulse-api pulse-api=r/pulse-api:v2.4.0',
    );
    expect(out).toContain('deployments.apps "pulse-api" not found');
    expect(out).toContain('kubectl argo rollouts get rollout pulse-api');
  });

  it('describe pod shows OOMKilled, exit code 137, and limits (R18.4)', () => {
    const w = advance(
      act(baseWorld(), { type: 'fault/set', id: 'stage-mem-overcommit', on: true }),
      14,
    );
    const pod = w.clusters.stage.workloads['media-worker'].pods.find((p) => p.lastTermination);
    expect(pod).toBeDefined();
    const out = text(w, `kubectl --context=stage describe pod ${pod?.name ?? ''}`);
    expect(out).toContain('Last State:     Terminated');
    expect(out).toContain('Reason:       OOMKilled');
    expect(out).toContain('Exit Code:    137');
    expect(out).toMatch(/memory:\s+2Gi/);
    const node = text(w, `kubectl --context=stage describe node ${pod?.node ?? ''}`);
    expect(node).toMatch(/memory\s+\d+Mi \(\d+%\)\s+\d+Mi \((1\d\d|[2-9]\d\d)%\)/);
  });

  it('exec curl shows Flannel vs Cilium enforcement (R18.3)', () => {
    let w = baseWorld();
    w = mutate(w, (d) => {
      for (const env of ['dev', 'stage'] as const) {
        const v = baselineValues('auth-core', env);
        v.networkPolicy = { enabled: true, ingress: [] };
        systemCommit(
          d,
          { [valuesPath('auth-core', env)]: renderValues('auth-core', env, v) },
          `default deny ${env}`,
        );
      }
    });
    w = advance(w, 2);
    expect(
      text(
        w,
        'kubectl --context=dev exec deploy/pulse-api -- curl -s http://auth-core:8443/healthz',
      ),
    ).toContain('"status":"ok"');
    const stage = execute(
      w,
      'kubectl --context=stage exec deploy/pulse-api -- curl -s -m 5 http://auth-core:8443/healthz',
    );
    expect(stage.lines.map((l) => l.text)).toEqual([
      'curl: (28) Connection timed out after 5001 milliseconds',
      'command terminated with exit code 28',
    ]);
    expect(text(w, 'kubectl --context=dev get netpol')).toContain(
      'Flannel, which does not enforce',
    );
    expect(text(w, 'kubectl --context=stage exec deploy/pulse-api -- ls')).toContain(
      'not simulated',
    );
  });

  it('logs, top, config, edit', () => {
    const w = baseWorld();
    const pod = w.clusters.prod.workloads['pulse-api'].pods[0]?.name ?? '';
    expect(text(w, `kubectl logs ${pod} --tail=3`).split('\n')).toHaveLength(3);
    expect(text(w, 'kubectl top pod -l app=pulse-api').split('\n')[0]).toMatch(
      /NAME\s+CPU\(cores\)\s+MEMORY\(bytes\)/,
    );
    expect(text(w, 'kubectl top node --context=stage')).toContain('stage-node-01');
    expect(text(w, 'kubectl config get-contexts')).toMatch(/\*\s+prod/);
    expect(text(w, 'kubectl edit deploy/pulse-web')).toContain('values.yaml');
  });

  it('mutating commands emit actions through the dispatcher (R12.5)', () => {
    let r = execute(baseWorld(), 'kubectl --context=stage scale deploy/pulse-web --replicas=4');
    expect(r.lines.map((l) => l.text)).toEqual(['deployment.apps/pulse-web scaled']);
    expect(r.world.clusters.stage.workloads['pulse-web'].replicas).toBe(4);
    expect(r.world.actionLog.at(-1)).toMatchObject({
      type: 'kube/scale',
      source: 'cli',
      raw: 'kubectl --context=stage scale deploy/pulse-web --replicas=4',
    });
    r = execute(
      r.world,
      `kubectl --context=stage patch deploy/media-worker --type merge -p '{"spec":{"template":{"spec":{"containers":[{"name":"media-worker","resources":{"limits":{"memory":"3Gi"}}}]}}}}'`,
    );
    expect(r.world.clusters.stage.workloads['media-worker'].resources.memLimMi).toBe(3072);
    r = execute(r.world, 'kubectl --context=stage delete netpol nope');
    expect(r.lines[0]?.tone).toBe('err');
    r = execute(r.world, 'kubectl config use-context dev');
    expect(r.world.session.kubeContext).toBe('dev');
  });
});

describe('kubectl argo rollouts and argocd', () => {
  const badRelease = () =>
    advance(
      mutate(baseWorld(), (d) => {
        const v = baselineValues('pulse-api', 'prod');
        v.image.tag = 'v2.4.1';
        systemCommit(
          d,
          { [valuesPath('pulse-api', 'prod')]: renderValues('pulse-api', 'prod', v) },
          'ci: bump pulse-api prod to v2.4.1',
          'ci-bot <ci@dev.pulsegrid.sim>',
          'a1f9c2e',
        );
      }),
      4,
    );

  it('get rollout shows the paused Blue-Green tree; promote finishes it', () => {
    let w = badRelease();
    const tree = text(w, 'kubectl argo rollouts get rollout pulse-api --context=prod');
    expect(tree).toContain('Status:          ॥ Paused');
    expect(tree).toContain('Message:         BlueGreenPause');
    expect(tree).toContain(':v2.4.1 (preview)');
    expect(tree).toContain('stable,active');
    w = execute(w, 'kubectl argo rollouts promote pulse-api --context=prod').world;
    expect(w.clusters.prod.workloads['pulse-api'].rollout?.phase).toBe('Healthy');
    expect(text(w, 'kubectl argo rollouts get rollout pulse-web --context=prod')).toContain(
      'not found',
    );
  });

  it('argocd app list/get/diff/history/set/sync/rollback', () => {
    let w = baseWorld();
    expect(text(w, 'argocd app list').split('\n')).toHaveLength(31);
    expect(text(w, 'argocd app get pulse-api-prod')).toContain(
      'Sync Status:        Synced to main (c58e2d4)',
    );
    expect(text(w, 'argocd app get pulse-api-prd')).toContain('did you mean "pulse-api-prod"');
    expect(text(w, 'argocd app diff pulse-api-prod')).toContain('no differences');
    w = execute(w, 'argocd app set auth-core-prod --self-heal=false').world;
    w = execute(w, 'kubectl --context=prod scale deploy/auth-core --replicas=1').world;
    const diff = execute(w, 'argocd app diff auth-core-prod').lines;
    expect(diff.some((l) => l.text === '-replicaCount: 1' && l.tone === 'err')).toBe(true);
    expect(diff.some((l) => l.text === '+replicaCount: 3' && l.tone === 'ok')).toBe(true);
    expect(text(w, 'argocd app rollback pulse-api-prod')).toContain(
      'rollback cannot be initiated when auto-sync is enabled',
    );
    const sync = execute(w, 'argocd app sync auth-core-prod');
    expect(sync.world.argo.apps['auth-core-prod']?.sync).toBe('Syncing');
    expect(text(w, 'argocd app history pulse-api-prod')).toContain('main (c58e2d4)');
    expect(text(w, 'argocd app set pulse-api-prod --sync-policy sometimes')).toContain(
      'invalid sync policy',
    );
  });
});

describe('git', () => {
  it('log, show, status, revert, push', () => {
    let w = baseWorld();
    expect(text(w, 'git log --oneline').split('\n')[0]).toBe(
      'c58e2d4 (HEAD -> main, origin/main) ci: bump pulse-api prod to v2.4.0',
    );
    expect(text(w, 'git log --oneline -n 2').split('\n')).toHaveLength(2);
    const show = execute(w, 'git show c58e2d4').lines;
    expect(show.some((l) => l.text === '-  tag: v2.3.9' && l.tone === 'err')).toBe(true);
    expect(show.some((l) => l.text === '+  tag: v2.4.0' && l.tone === 'ok')).toBe(true);
    expect(text(w, 'git status')).toContain('nothing to commit, working tree clean');
    w = execute(w, 'git revert c58e2d4').world;
    expect(text(w, 'git status')).toContain("ahead of 'origin/main' by 1 commit");
    const push = execute(w, 'git push');
    expect(push.lines.map((l) => l.text).join('\n')).toMatch(
      /c58e2d4\.\.[0-9a-f]{7}\s+main -> main/,
    );
    expect(push.world.git.remoteHead).toBe(push.world.git.localHead);
    expect(text(w, 'git commit')).toContain('requires a value');
    expect(text(w, 'git revert nope')).toContain("bad revision 'nope'");
  });
});

describe('curl and dig (R19.3)', () => {
  it('dig shows CDN addresses when Proxied and the LB when DNS-only', () => {
    let w = baseWorld();
    expect(text(w, 'dig +short pulsegrid.sim')).toBe('203.0.113.10\n203.0.113.11');
    expect(text(w, 'dig pulsegrid.sim')).toContain('status: NOERROR');
    expect(text(w, 'dig nope.pulsegrid.sim')).toContain('status: NXDOMAIN');
    w = act(w, { type: 'edge/update', patch: { dnsMode: 'dns-only' } });
    expect(text(w, 'dig +short pulsegrid.sim')).toBe('198.51.100.20');
  });

  it('curl -I shows cache headers; bad cache keys miss', () => {
    let w = baseWorld();
    const h = text(w, 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg');
    expect(h).toContain('HTTP/2 ');
    expect(h).toMatch(/x-cache: (HIT|MISS)/);
    expect(h).toContain('vary: Accept-Encoding');
    expect(h).toContain('x-cache-key: pulsegrid.sim/imgproxy/w_640/hero.jpg');
    w = advance(act(w, { type: 'fault/set', id: 'cache-key-explosion', on: true }), 1);
    const bad = text(w, 'curl -I "https://pulsegrid.sim/imgproxy/w_640/hero.jpg?v=9"');
    expect(bad).toContain('vary: Accept-Encoding, User-Agent');
    expect(bad).toContain('x-cache-key: pulsegrid.sim/imgproxy/w_640/hero.jpg?v=9 ua=curl/8.9.1');
  });

  it('WAF in Block mode returns 403 for signed image URLs; Log mode only annotates', () => {
    let w = act(baseWorld(), { type: 'edge/wafRule', id: 'sqli-generic-942', mode: 'block' });
    expect(text(w, 'curl -I "https://pulsegrid.sim/imgproxy/a.jpg?sig=FAKEsig01"')).toContain(
      'HTTP/2 403',
    );
    expect(tones(w, 'curl -I "https://pulsegrid.sim/imgproxy/a.jpg?sig=FAKEsig01"')[0]).toBe(
      'warn',
    );
    w = act(w, { type: 'edge/wafRule', id: 'sqli-generic-942', mode: 'log' });
    expect(text(w, 'curl -I "https://pulsegrid.sim/imgproxy/a.jpg?sig=FAKEsig01"')).toContain(
      'x-pg-waf: log rule=sqli-generic-942',
    );
  });

  it('curl reports 504s during an origin storm and resolves names like a laptop would', () => {
    let w = act(baseWorld(), { type: 'fault/set', id: 'cache-key-explosion', on: true });
    w = act(w, { type: 'fault/set', id: 'traefik-single-replica', on: true });
    w = advance(w, 5);
    const statuses = Array.from(
      { length: 40 },
      (_, i) =>
        text(w, `curl -I "https://pulsegrid.sim/imgproxy/w_640/p${i}.jpg?v=${i}"`).split('\n')[0],
    );
    expect(statuses).toContain('HTTP/2 504');
    expect(text(w, 'curl http://auth-core:8443/healthz')).toContain(
      'Could not resolve host: auth-core',
    );
    expect(text(w, 'curl -v https://api.pulsegrid.sim/api/v1/feed')).toContain(
      '* Connected to api.pulsegrid.sim (203.0.113.10) port 443',
    );
  });
});

describe('tsh and psql (R12.8)', () => {
  it('psql needs a Teleport certificate first', () => {
    let w = baseWorld();
    expect(text(w, 'psql -c "select 1"')).toContain('no valid Teleport certificate');
    w = execute(w, 'tsh login --proxy=teleport.dev.pulsegrid.sim').world;
    expect(text(w, 'tsh status')).toContain('Logged in as:       oncall');
    const out = text(
      w,
      'psql -c "SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
    );
    expect(out).toContain('pgbouncer 10.50.5.10:6432');
    expect(out.split('\n')[3]).toMatch(/^ feed_events /);
    expect(out).toContain('(4 rows)');
    w = execute(w, 'psql -c "VACUUM posts"').world;
    expect(w.data.postgres.tables.find((t) => t.name === 'posts')?.deadTup).toBe(0);
    expect(text(w, 'psql -c "ALTER SYSTEM SET autovacuum = off"')).toContain('permission denied');
    expect(text(w, 'tsh login --proxy=evil.pulsegrid.sim')).toContain('unknown proxy');
  });

  it('expires certificates after 12 simulated hours', () => {
    let w = execute(baseWorld(), 'tsh login').world;
    w = mutate(w, (d) => {
      d.tick += 361;
    });
    expect(text(w, 'psql -c "select 1"')).toContain('certificate has expired');
  });
});

describe('aws and docker', () => {
  it('s3 rm on a versioned bucket leaves recoverable versions', () => {
    let w = baseWorld();
    expect(text(w, 'aws s3 ls s3://pulsegrid-media-prod/')).toContain('PRE originals/');
    const rm = execute(w, 'aws s3 rm s3://pulsegrid-media-prod/originals/hero.jpg');
    w = rm.world;
    expect(rm.lines.map((l) => l.text).join('\n')).toContain('delete markers');
    expect(text(w, 'aws s3 ls s3://pulsegrid-media-prod/ --recursive')).not.toContain(
      'originals/hero.jpg',
    );
    const versions = JSON.parse(
      text(
        w,
        'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/hero.jpg',
      ),
    ) as {
      Versions: { VersionId: string }[];
      DeleteMarkers: { VersionId: string; IsLatest: boolean }[];
    };
    expect(versions.Versions).toHaveLength(1);
    expect(versions.DeleteMarkers[0]?.IsLatest).toBe(true);
    w = execute(
      w,
      `aws s3api delete-object --bucket pulsegrid-media-prod --key originals/hero.jpg --version-id ${versions.DeleteMarkers[0]?.VersionId ?? ''}`,
    ).world;
    expect(text(w, 'aws s3 ls s3://pulsegrid-media-prod/ --recursive')).toContain(
      'originals/hero.jpg',
    );
    expect(text(w, 'aws s3api get-bucket-versioning --bucket pulsegrid-media-stage')).toBe('{}');
    expect(text(w, 'aws s3 ls s3://nope/')).toContain('NoSuchBucket');
  });

  it('docker shows Obs-VM containers and Prometheus retention flags', () => {
    const w = baseWorld();
    expect(text(w, 'docker ps')).toContain('prom/prometheus');
    expect(text(w, 'docker inspect prometheus')).toContain('--storage.tsdb.retention.size=10GB');
    expect(text(w, 'docker logs loki --tail 4').split('\n')).toHaveLength(4);
    expect(text(w, 'docker logs nope')).toContain('No such container');
  });
});

describe('builtins', () => {
  it('help, history, clear', () => {
    const w = baseWorld();
    expect(text(w, 'help')).toContain('kubectl');
    expect(text(w, 'help git')).toContain(`git show ${w.git.localHead}`);
    expect(text(w, 'help kubectl')).not.toContain('<pod>');
    expect(execute(w, 'history', { history: ['a', 'b'] }).lines.map((l) => l.text)).toEqual([
      '   1  a',
      '   2  b',
    ]);
    expect(execute(w, 'clear').clear).toBe(true);
    expect(execute(w, '   ').lines).toEqual([]);
  });
});
