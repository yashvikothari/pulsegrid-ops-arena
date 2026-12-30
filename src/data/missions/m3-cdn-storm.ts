/** Mission 3: CDN 504 image storm (R19, design §12). */
import { servingPods } from '../../sim/controllers/kube';
import { wafFpRate } from '../../sim/metrics/edge';
import { baselineValues } from '../../sim/world/baseline';
import type { ActionLogEntry, World } from '../../sim/world/types';
import { renderValues, valuesPath } from '../../sim/world/values';
import type { MissionDef } from '../../types/content';
import { gitValues, payload, pushedValues } from './helpers';

const WAF_RULE = 'sqli-generic-942';
const traefikFix = renderValues('traefik', 'prod', baselineValues('traefik', 'prod'));

/** Edge changes that shrink the image cache key. */
function fixesCacheKey(e: ActionLogEntry): boolean {
  if (e.type !== 'edge/update') return false;
  const patch = (payload(e)['patch'] ?? {}) as Record<string, unknown>;
  const rule = (patch['imgproxyRule'] ?? {}) as Record<string, unknown>;
  return (
    rule['normalizeKey'] === true ||
    (patch['cacheKeyQuery'] !== undefined && patch['cacheKeyQuery'] !== 'all')
  );
}

function scalesImgProxy(e: ActionLogEntry): boolean {
  if (e.type === 'kube/scale')
    return payload(e)['name'] === 'img-proxy' && payload(e)['env'] === 'prod';
  return (
    (pushedValues(e, 'img-proxy', 'prod')?.replicaCount ?? 0) >
    baselineValues('img-proxy', 'prod').replicaCount
  );
}

export const m3: MissionDef<World, ActionLogEntry> = {
  id: 'm3-cdn-storm',
  number: 3,
  title: 'CDN 504 Image Storm',
  pillars: ['edge', 'obs', 'k8s'],
  briefing: {
    situation:
      'Images on pulsegrid.sim load slowly or not at all. The CDN reports 504 Gateway Timeout from the origin. Last week the edge config was "simplified", Traefik in prod was scaled down to save cost, and the SQL-injection WAF rule was switched from Log to Block.',
    impact:
      'Feed pages show broken images, the CDN serves 504s, and the error budget is burning fast. Several things are wrong at once.',
    pages: [
      'PAGE cdn: origin 504 rate > 1% for 5m',
      'PAGE prod/traefik: p99 > 5s',
      'TICKET support: "images missing on mobile"',
    ],
  },
  parMttrSec: 600,
  faults: ['cache-key-explosion', 'traefik-single-replica'],
  setup(w) {
    const rule = w.edge.wafRules.find((r) => r.id === WAF_RULE);
    if (rule) rule.mode = 'block';
    w.traffic.crawler.active = true;
  },
  objectives: [
    {
      id: 'cache-hit',
      label: 'CDN cache hit at or above 85%',
      check: (w) => w.metrics.edge.hitPct >= 85,
      hints: {
        l1: 'Ask the CDN whether it served an image from cache, and what it used as the cache key.',
        l2: 'The CDN stores one object per cache key. If the key includes every query string and the User-Agent, each request is a new key and a guaranteed miss. Origin load is edge load × (1 − hit ratio).',
        l3: {
          text: 'In Config → Edge, turn on "Normalize /imgproxy cache key" (or set query strings to Allow-list and Vary to Normalize).',
          command: 'curl -I "https://pulsegrid.sim/imgproxy/w_640/hero.jpg?v=123"',
          why: 'The x-cache-key header shows the query string and user agent in the key. Normalizing collapses all variants of one image into one cached object, so hit ratio returns to about 89%.',
        },
      },
    },
    {
      id: 'no-504',
      label: 'edge 504 rate below 1%',
      check: (w) => w.metrics.edge.rate504Pct < 1,
      hints: {
        l1: 'A 504 is the CDN giving up on a slow origin. What makes the origin slow?',
        l2: 'The CDN waits 10 s for the origin. Origin latency grows with load because Traefik queues requests and S3 slows down under heavy miss traffic.',
        l3: {
          text: 'Fix the cache key first, then check origin p99 in Grafana.',
          why: 'Removing most origin requests drops queueing at Traefik and S3 latency together, which pulls p99 far below the 10 s timeout.',
        },
      },
    },
    {
      id: 'p99',
      label: 'prod origin p99 below 800 ms',
      check: (w) => w.metrics.env.prod.p99Ms < 800,
      hints: {
        l1: 'Look at Traefik utilization on the map and the origin p99 panel.',
        l2: 'Queueing delay grows sharply as utilization nears 100%. One Traefik replica at its CPU limit cannot route the remaining origin traffic quickly.',
        l3: {
          text: 'Fix the cache key, then scale Traefik through values.yaml. The cache fix alone leaves the single Traefik pod close to saturation.',
          why: 'The cache fix lowers the arrival rate and extra Traefik replicas raise capacity. Queueing depends on utilization (arrivals ÷ capacity), so you want headroom on both sides.',
        },
      },
    },
    {
      id: 'traefik',
      label: 'Traefik runs 2 or more ready replicas, set in values.yaml',
      check: (w) =>
        (gitValues(w, 'traefik', 'prod')?.replicaCount ?? 0) >= 2 &&
        servingPods(w.clusters.prod.workloads.traefik).length >= 2,
      hints: {
        l1: 'How many Traefik pods are there in prod, and who decides that number?',
        l2: 'Traefik is managed by ArgoCD like everything else. kubectl scale is reverted by selfHeal, so the replica count must change in git.',
        l3: {
          text: 'In Config → GitOps, open apps/traefik/prod/values.yaml, set replicaCount: 3, and Commit & Push.',
          command: 'argocd app get traefik-prod',
          why: 'ArgoCD syncs the new count in about 3 s and selfHeal then keeps it. Three replicas also survive losing one node.',
        },
      },
    },
    {
      id: 'waf',
      label:
        'no WAF false-positive blocks on /imgproxy, with the rule still on (Log mode or a path exception)',
      check: (w) => {
        const rule = w.edge.wafRules.find((r) => r.id === WAF_RULE);
        return !!rule && rule.mode !== 'off' && wafFpRate(w.edge, '/imgproxy/x') === 0;
      },
      hints: {
        l1: 'Request a signed image URL and read the response status and headers.',
        l2: 'Signed image URLs carry a sig= parameter that looks like an injection pattern to the generic SQLi rule. In Block mode every false positive is a failed image, and clients retry with a fresh URL, adding even more uncacheable load.',
        l3: {
          text: `Set WAF rule ${WAF_RULE} to Log, or add the path exception /imgproxy/* and keep it in Block.`,
          command: 'curl -I "https://pulsegrid.sim/imgproxy/w_640/hero.jpg?sig=FAKEsig01"',
          why: 'Log mode records would-be blocks without breaking users while the rule is tuned. A path exception removes a path the rule cannot judge correctly. Both keep the rule protecting the API.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'scaled-img-proxy',
      label: 'Scaled img-proxy before fixing the cache',
      why: 'img-proxy was slow because it received thousands of avoidable misses. More replicas push even more traffic at S3 while the real cause stays.',
      detect: (log) => {
        const scale = log.findIndex(scalesImgProxy);
        if (scale < 0) return false;
        const fix = log.findIndex(fixesCacheKey);
        return fix < 0 || scale < fix;
      },
    },
    {
      id: 'waf-off',
      label: 'Disabled the WAF entirely',
      why: 'Turning every rule off removes the false positive and all protection with it. Tune the one noisy rule instead.',
      detect: (_log, w) => w.edge.wafRules.every((r) => r.mode === 'off'),
    },
    {
      id: 'kubectl-traefik',
      label: 'Scaled Traefik with kubectl',
      why: 'selfHeal reverts kubectl scale within seconds. The replica count belongs in values.yaml.',
      detect: (log) =>
        log.some(
          (e) =>
            e.type === 'kube/scale' &&
            payload(e)['name'] === 'traefik' &&
            payload(e)['env'] === 'prod',
        ),
    },
  ],
  checkpoint: {
    prompt: 'Which single change removed the most load, and why?',
    correctId: 'd',
    options: [
      {
        id: 'a',
        text: 'Scaling Traefik, because more replicas handle more requests.',
        explanation:
          'It added capacity, but origin traffic stayed about 6× higher than normal until the cache key was fixed.',
      },
      {
        id: 'b',
        text: 'Switching the WAF rule to Log, because blocked requests were the main load.',
        explanation:
          'False positives were about 6% of image traffic plus retries. That matters, but most load came from cache misses.',
      },
      {
        id: 'c',
        text: 'Blocking the dev crawler, because bots caused the storm.',
        explanation:
          'The crawler was 150 requests per second. It made things worse but was not the main cause.',
      },
      {
        id: 'd',
        text: 'Normalizing the cache key, because origin traffic is edge traffic × (1 − hit ratio).',
        explanation:
          'Correct. Going from 14% to about 89% hit ratio cuts misses from 86% to 11% of image traffic, roughly 8× less origin load. Queueing and S3 latency then fall on their own.',
      },
    ],
    hints: {
      l1: 'Compare origin RPS before and after each change.',
      l2: 'Origin RPS = edge RPS × miss ratio. Which change moved the miss ratio?',
      l3: {
        text: 'The cache key change moved hit ratio from 14% to about 89%.',
        why: 'Every other symptom scaled with origin load.',
      },
    },
  },
  postmortem: {
    rootCause:
      'An edge config change put every query string and the User-Agent into the image cache key. Cache hit ratio fell from about 89% to 14%, multiplying origin traffic.',
    contributing: [
      'Traefik in prod was scaled to a single replica, so the extra origin load queued at its CPU limit.',
      'S3 fetch latency rose to about 2.5 s under the miss storm.',
      `WAF rule ${WAF_RULE} in Block mode rejected signed image URLs, and client retries added uncacheable load.`,
      'A crawler on the dev VM (198.51.100.31) requested prod images with unique query strings.',
    ],
    lessons: [
      'Treat the cache key as part of capacity planning: origin load = edge load × (1 − hit ratio).',
      'Fix the cause before scaling the symptom.',
      'Roll WAF rules out in Log mode and review false positives before switching to Block.',
      'Keep dev tooling off prod endpoints, or block it at the edge.',
    ],
    creditActions: [
      {
        label: 'Blocked the dev crawler with Bot management (contributing factor)',
        match: (e) =>
          e.type === 'edge/update' &&
          ((payload(e)['patch'] ?? {}) as Record<string, unknown>)['botManagement'] === true,
      },
    ],
  },
  solutionScript: [
    'curl -I "https://pulsegrid.sim/imgproxy/w_640/hero.jpg?v=123"',
    'curl -I "https://pulsegrid.sim/imgproxy/w_640/hero.jpg?sig=FAKEsig01"',
    `ui:${JSON.stringify({ type: 'edge/update', patch: { imgproxyRule: { normalizeKey: true } } })}`,
    `ui:${JSON.stringify({ type: 'git/commitAndPush', path: valuesPath('traefik', 'prod'), content: traefikFix, message: 'fix(traefik): 3 replicas in prod' })}`,
    `ui:${JSON.stringify({ type: 'edge/wafRule', id: WAF_RULE, mode: 'log' })}`,
    `ui:${JSON.stringify({ type: 'edge/update', patch: { botManagement: true } })}`,
    'tick 6',
  ],
};
