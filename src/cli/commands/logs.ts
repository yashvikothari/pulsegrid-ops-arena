/** Synthetic log lines generated from World state, so logs reflect what is actually wrong. */
import { PRIVATE_IPS } from '../../data/network';
import { canReach, servingPods } from '../../sim/controllers/kube';
import { servingTag } from '../../sim/world/selectors';
import type { EnvId, Pod, Workload, World } from '../../sim/world/types';
import { fmtMs, timestamp, unitHash } from '../format';
import { clusterIp } from './common';

const EXTERNAL_PUSH_GW = '203.0.113.77';

export function podLogs(world: World, env: EnvId, wl: Workload, pod: Pod, tail = 12): string[] {
  const c = world.clusters[env];
  const m = world.metrics;
  const out: string[] = [];
  const t = world.tick;
  const rnd = (i: number) => unitHash(`${pod.name}:${t}:${i}`);
  const tag = pod.tag;
  const errRate = wl.profile.tagErrorRates[tag] ?? 0;
  for (let i = 0; i < tail; i++) {
    const ts = timestamp(t, -((tail - i) * 1700 + Math.floor(rnd(i) * 900)));
    const r = rnd(i + 100);
    let line: string;
    switch (wl.name) {
      case 'pulse-api': {
        const authOk =
          canReach(c, 'pulse-api', 'auth-core', 8443) &&
          servingPods(c.workloads['auth-core']).length > 0;
        if (!authOk && r < 0.45) {
          line = `level=error msg="auth-core call failed" err="dial tcp ${clusterIp(env, 'auth-core')}:8443: i/o timeout" route=/api/v1/session`;
        } else if (errRate > 0.01 && r < 0.4) {
          line = `level=error msg="panic recovered: nil pointer dereference in feed.Rank" version=${tag} route=/api/v1/feed status=500`;
        } else if (m.data.dbLatencyMs > 12 && r < 0.5) {
          line = `level=warn msg="slow query" table=posts duration=${fmtMs(m.data.dbLatencyMs * 9)} pool=pgbouncer`;
        } else {
          line = `level=info msg="GET /api/v1/feed" status=200 duration=${Math.round(30 + r * 25)}ms version=${tag}`;
        }
        break;
      }
      case 'img-proxy': {
        const s3 = m.env[env].s3FetchMs;
        line =
          s3 > 1000 && r < 0.6
            ? `level=warn msg="s3 fetch slow" bucket=pulsegrid-media-${env === 'prod' ? 'prod' : 'stage'} key=originals/hero.jpg duration=${fmtMs(s3 * (0.8 + r * 0.3))}`
            : `level=info msg="resize" src=originals/hero.jpg w=640 duration=${Math.round(20 + r * 30)}ms cache=miss`;
        break;
      }
      case 'media-worker':
        line =
          pod.lastTermination?.reason === 'OOMKilled' && r < 0.3
            ? `level=warn msg="memory high" rss=${Math.round(pod.memMi)}Mi job=transcode-${Math.floor(r * 9000)}`
            : `level=info msg="job done" job=transcode-${Math.floor(r * 9000)} rss=${Math.round(pod.memMi)}Mi`;
        if (wl.profile.needsEgress && !world.network.natAttached && env !== 'dev' && r < 0.6) {
          line = `level=error msg="fetch remote media failed" err="dial tcp ${EXTERNAL_PUSH_GW}:443: i/o timeout (no route via NAT)"`;
        }
        break;
      case 'notify-svc':
        line =
          !world.network.natAttached && env !== 'dev'
            ? `level=error msg="push send failed" provider=push-gateway err="dial tcp ${EXTERNAL_PUSH_GW}:443: i/o timeout"`
            : `level=info msg="push sent" provider=push-gateway latency=${Math.round(80 + r * 60)}ms`;
        break;
      case 'traefik': {
        const status =
          r * 100 < m.env[env].rate504Pct ? 504 : r * 100 < m.env[env].rate5xxPct ? 502 : 200;
        const ua =
          world.traffic.crawler.active && r > 0.85 ? 'pulse-crawler-dev/0.3' : 'Mozilla/5.0';
        line = `${PRIVATE_IPS.l4LbPrivate} - - [${ts}] "GET /imgproxy/w_640/hero.jpg HTTP/1.1" ${status} 48213 "-" "${ua}" ${Math.round(m.env[env].p99Ms * (0.3 + r * 0.7))}ms`;
        break;
      }
      case 'auth-core':
        line = `level=info msg="token issued" client=pulse-web duration=${Math.round(10 + r * 15)}ms`;
        break;
      default:
        line = `level=info msg="ok" service=${wl.name} version=${servingTag(wl)}`;
    }
    out.push(wl.name === 'traefik' ? line : `${ts} ${line}`);
  }
  return out;
}
