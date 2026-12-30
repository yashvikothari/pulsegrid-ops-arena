/**
 * CDN cache and WAF model (design.md §8.3). The same numbers are taught in the Lab:
 * every distinct cache key is a separate object, so extra key variants lower the hit ratio.
 */
import type { EdgeConfig, WafRule, World } from '../world/types';

export const BASE_HIT = 0.92;
export const QUERY_FACTOR: Record<EdgeConfig['cacheKeyQuery'], number> = {
  ignore: 1,
  allowlist: 0.97,
  all: 0.35,
};
export const VARY_FACTOR: Record<EdgeConfig['varyHandling'], number> = {
  'ignore-user-agent': 1,
  normalize: 0.95,
  'honor-all': 0.5,
};
/** Clients retry a blocked request this many times on average, each with a fresh signed URL. */
export const RETRY_FACTOR = 1.5;
export const IMG_PATH = '/imgproxy/x';
export const API_PATH = '/api/v1/x';

export function globMatch(glob: string, path: string): boolean {
  if (glob.endsWith('*')) return path.startsWith(glob.slice(0, -1));
  return glob === path;
}

export function ruleAppliesTo(rule: WafRule, path: string): boolean {
  const inScope = rule.paths.length === 0 || rule.paths.some((g) => globMatch(g, path));
  const excepted = rule.pathExceptions.some((g) => globMatch(g, path));
  return inScope && !excepted;
}

/** Whether image cache keys ignore per-request noise (random query strings, User-Agent). */
export function imageKeyNormalized(edge: EdgeConfig): boolean {
  return (
    (edge.imgproxyRule.enabled && edge.imgproxyRule.normalizeKey) || edge.cacheKeyQuery !== 'all'
  );
}

export function imageHitRatio(edge: EdgeConfig): number {
  if (edge.dnsMode === 'dns-only') return 0;
  if (edge.imgproxyRule.enabled && edge.imgproxyRule.normalizeKey)
    return BASE_HIT * QUERY_FACTOR.allowlist;
  return BASE_HIT * QUERY_FACTOR[edge.cacheKeyQuery] * VARY_FACTOR[edge.varyHandling];
}

/** Combined false-positive rate of WAF rules in the given modes for a path. */
export function wafFpRate(
  edge: EdgeConfig,
  path: string,
  modes: WafRule['mode'][] = ['block'],
): number {
  let pass = 1;
  for (const r of edge.wafRules)
    if (modes.includes(r.mode) && ruleAppliesTo(r, path)) pass *= 1 - r.fpRate;
  return 1 - pass;
}

export interface EdgeResult {
  edgeRps: number;
  cacheableRps: number;
  hitPct: number;
  botRps: number;
  botBlockedRps: number;
  wafBlockedRps: number;
  wafFalsePositiveRps: number;
  wafLoggedRps: number;
  retryRps: number;
  imgOriginRps: number;
  dynamicOriginRps: number;
}

export function computeEdge(edge: EdgeConfig, traffic: World['traffic']): EdgeResult {
  const proxied = edge.dnsMode === 'proxied';
  const crawlerRps = traffic.crawler.active ? traffic.crawler.rps : 0;
  const botBlockedRps = proxied && edge.botManagement ? crawlerRps : 0;
  const botPassed = crawlerRps - botBlockedRps;

  const fpImg = proxied ? wafFpRate(edge, IMG_PATH) : 0;
  const fpDyn = proxied ? wafFpRate(edge, API_PATH) : 0;
  const imgBlocked = traffic.imgRps * fpImg;
  const dynBlocked = traffic.dynamicRps * fpDyn;
  const retryRps = (imgBlocked + dynBlocked) * RETRY_FACTOR;
  const loggedFp = proxied
    ? traffic.imgRps * wafFpRate(edge, IMG_PATH, ['log']) +
      traffic.dynamicRps * wafFpRate(edge, API_PATH, ['log'])
    : 0;

  const hImg = imageHitRatio(edge);
  const hBot = imageKeyNormalized(edge) ? hImg : 0;
  const legitImg = traffic.imgRps - imgBlocked;
  const cacheableRps = legitImg + botPassed;
  const hits = legitImg * hImg + botPassed * hBot;

  return {
    edgeRps: traffic.imgRps + traffic.dynamicRps + crawlerRps + retryRps,
    cacheableRps,
    hitPct: cacheableRps > 0 ? (hits / cacheableRps) * 100 : 0,
    botRps: crawlerRps,
    botBlockedRps,
    wafBlockedRps: imgBlocked + dynBlocked + botBlockedRps,
    wafFalsePositiveRps: imgBlocked + dynBlocked,
    wafLoggedRps: loggedFp,
    retryRps,
    // Retried requests carry fresh signatures, so they miss the cache and reach the origin.
    imgOriginRps: cacheableRps - hits + retryRps,
    dynamicOriginRps: traffic.dynamicRps - dynBlocked,
  };
}
