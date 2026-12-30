import { describe, expect, it } from 'vitest';
import { execute } from '../../cli/execute';
import { commandDrills } from '../../data/drills/commands';
import {
  buildDrillWorld,
  commandMatches,
  fillPlaceholders,
  gradeCommand,
  subjectPod,
} from './commandDrill';

describe('command drill matching (R9.3)', () => {
  it('accepts flag-order and flag-form variants', () => {
    const p = 'kubectl --context=stage describe pod <pod>';
    expect(commandMatches('kubectl describe pod mw-1 --context stage', p, 'stage', 'mw-1')).toBe(
      true,
    );
    expect(commandMatches('kubectl describe po mw-1', p, 'stage', 'mw-1')).toBe(true);
    expect(commandMatches('kubectl describe pods/mw-1 -n pulsegrid', p, 'stage', 'mw-1')).toBe(
      true,
    );
    expect(commandMatches('kubectl describe pod mw-1 --context=prod', p, 'stage', 'mw-1')).toBe(
      false,
    );
    expect(
      commandMatches(
        'curl --head https://pulsegrid.sim/imgproxy/a.jpg?v=1',
        'curl -I https://pulsegrid.sim/imgproxy/<any>',
        'prod',
      ),
    ).toBe(true);
  });
});

for (const d of commandDrills) {
  describe(`drill ${d.id}`, () => {
    const w = buildDrillWorld(d);
    const pod = subjectPod(d, w);

    it('every accepted command runs without errors and is graded as accepted', () => {
      for (const a of d.accepted) {
        const cmd = fillPlaceholders(a, pod).replace(/<any>/g, 'originals/hero.jpg');
        const r = execute(w, cmd);
        expect(
          r.lines.some((l) => l.tone === 'err' && !/^[-+]/.test(l.text)),
          `${cmd}\n${r.lines.map((l) => l.text).join('\n')}`,
        ).toBe(false);
        expect(gradeCommand(d, cmd, w).kind, cmd).toBe('accepted');
      }
    });

    it('chips are graded consistently and wrong answers explain themselves', () => {
      for (const c of d.chips)
        expect(['accepted', 'wrong'], c).toContain(
          gradeCommand(d, fillPlaceholders(c, pod), w).kind,
        );
      for (const x of d.wrong) {
        const cmd = fillPlaceholders(x.command, pod).replace(/<any>/g, 'originals/');
        expect(gradeCommand(d, cmd, w), cmd).toEqual({ kind: 'wrong', why: x.why });
      }
    });
  });
}

describe('drill worlds show the symptom', () => {
  const byId = (id: string) => commandDrills.find((d) => d.id === id) ?? commandDrills[0]!;
  const run = (id: string, cmd: string) => {
    const d = byId(id);
    const w = buildDrillWorld(d);
    return execute(w, fillPlaceholders(cmd, subjectPod(d, w)))
      .lines.map((l) => l.text)
      .join('\n');
  };
  it('OOM, cache miss, diff, throttle, bloat, delete marker, paused rollout', () => {
    expect(run('cmd.oom-restart', 'kubectl describe pod <pod>')).toContain(
      'Reason:       OOMKilled',
    );
    expect(
      run('cmd.cdn-cache', 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg?v=7'),
    ).toContain('x-cache: MISS');
    expect(run('cmd.argocd-diff', 'argocd app diff pulse-web-prod')).toContain('-replicaCount: 5');
    expect(run('cmd.cpu-throttle', 'kubectl top pod -l app=pulse-web')).toMatch(
      /pulse-web-\S+\s+80m/,
    );
    expect(
      run(
        'cmd.pg-bloat',
        'psql -c "SELECT relname, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
      ),
    ).toContain('feed_events');
    expect(
      run(
        'cmd.s3-versions',
        'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/hero.jpg',
      ),
    ).toContain('dmFAKEhero01');
    expect(
      run('cmd.rollout-stuck', 'kubectl argo rollouts get rollout pulse-api --context=prod'),
    ).toContain('BlueGreenPause');
  });
});
