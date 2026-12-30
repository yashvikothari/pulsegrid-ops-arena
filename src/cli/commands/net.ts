/** `curl` and `dig` from the engineer's laptop (task 10.5, R19.3). */
import { HOSTS, PRIVATE_IPS, PUBLIC_IPS } from '../../data/network';
import { servingPods } from '../../sim/controllers/kube';
import { imageHitRatio, imageKeyNormalized, ruleAppliesTo } from '../../sim/metrics/edge';
import { timeoutFraction } from '../../sim/metrics/origin';
import type { World } from '../../sim/world/types';
import { fmtMs, unitHash } from '../format';
import { flagStr, type ParsedArgs } from '../parse';
import { err, fail, lines, muted, out, type CliContext, type CliResult, type Line } from '../types';

const PROD_HOSTS = new Set<string>([HOSTS.web, HOSTS.api, HOSTS.img]);
const STAGE_HOSTS = new Set<string>([HOSTS.stageWeb, HOSTS.stageApi]);
const DEV_TOOL_IPS: Record<string, string> = {
  [HOSTS.argocd]: PUBLIC_IPS.devVmPublic,
  [HOSTS.git]: PUBLIC_IPS.devVmPublic,
  [HOSTS.grafana]: PUBLIC_IPS.obsVmPublic,
  [HOSTS.teleport]: PUBLIC_IPS.teleportProxy,
  'dev.pulsegrid.sim': PUBLIC_IPS.devVmPublic,
};

/** A records for a hostname, or null for NXDOMAIN. */
export function resolveA(world: World, name: string): string[] | null {
  const host = name.toLowerCase().replace(/\.$/, '');
  if (PROD_HOSTS.has(host))
    return world.edge.dnsMode === 'proxied'
      ? [PUBLIC_IPS.cdnEdgeA, PUBLIC_IPS.cdnEdgeB]
      : [PUBLIC_IPS.l4Lb];
  if (STAGE_HOSTS.has(host)) return [PUBLIC_IPS.l4Lb];
  const tool = DEV_TOOL_IPS[host];
  return tool ? [tool] : null;
}

export function digCommand(ctx: CliContext): CliResult {
  const p = ctx.args;
  const short = p.positionals.includes('+short');
  const name = p.positionals.find(
    (x) => !x.startsWith('+') && !x.startsWith('@') && !/^(A|AAAA|CNAME|MX|TXT|NS)$/i.test(x),
  );
  if (!name) return fail('usage: dig [+short] <name>');
  const ips = resolveA(ctx.world, name);
  const fqdn = `${name.replace(/\.$/, '')}.`;
  if (short) return { lines: (ips ?? []).map(out) };
  const status = ips ? 'NOERROR' : 'NXDOMAIN';
  const L = [
    `; <<>> DiG 9.18.28 <<>> ${name}`,
    ';; global options: +cmd',
    ';; Got answer:',
    `;; ->>HEADER<<- opcode: QUERY, status: ${status}, id: ${Math.floor(unitHash(name) * 60000)}`,
    `;; flags: qr rd ra; QUERY: 1, ANSWER: ${ips?.length ?? 0}, AUTHORITY: 0, ADDITIONAL: 1`,
    '',
    ';; QUESTION SECTION:',
    `;${fqdn}\t\t\tIN\tA`,
    '',
  ];
  if (ips && ips.length) {
    L.push(';; ANSWER SECTION:', ...ips.map((ip) => `${fqdn}\t\t300\tIN\tA\t${ip}`), '');
  }
  L.push(';; Query time: 14 msec', ';; SERVER: 10.50.0.2#53(10.50.0.2) (UDP)');
  const notes: Line[] = [];
  if (ips && PROD_HOSTS.has(name.replace(/\.$/, ''))) {
    notes.push(
      muted(
        ctx.world.edge.dnsMode === 'proxied'
          ? 'note: 203.0.113.x are CDN edge addresses (Proxied). The origin IP stays hidden.'
          : 'note: 198.51.100.20 is the L4 load balancer (DNS-only). Traffic skips the CDN and WAF.',
      ),
    );
  }
  return { lines: [...L.map(out), ...notes] };
}

interface Resp {
  status: number;
  headers: [string, string][];
  body: string;
  latencyMs: number;
}

function header(r: Resp, k: string, v: string) {
  r.headers.push([k, v]);
}

/** Simulates one HTTP request against PulseGrid. Deterministic per URL and tick. */
export function simulateRequest(
  world: World,
  u: URL,
  userAgent: string,
): Resp | { error: string; code: number } {
  const host = u.hostname;
  const isProd = PROD_HOSTS.has(host);
  const isStage = STAGE_HOSTS.has(host);
  if (DEV_TOOL_IPS[host]) {
    return {
      status: 200,
      headers: [
        ['content-type', 'text/html'],
        ['server', 'traefik'],
      ],
      body: '<html><title>Sign in</title>…</html>',
      latencyMs: 40,
    };
  }
  if (!isProd && !isStage) {
    if (!host.includes('.'))
      return {
        error: `Could not resolve host: ${host}\nhint: cluster service names only resolve inside the cluster. Use kubectl exec <pod> -- curl http://${host}:<port>`,
        code: 6,
      };
    return { error: `Could not resolve host: ${host}`, code: 6 };
  }
  const env = isProd ? 'prod' : 'stage';
  const m = world.metrics.env[env];
  const path = u.pathname;
  const isImg = path.startsWith('/imgproxy/');
  const isApi = path.startsWith('/api/') || host.startsWith('api.');
  const seed = `${u.href}|${world.tick}`;
  const r1 = unitHash(`${seed}|a`);
  const r2 = unitHash(`${seed}|b`);
  const proxied = isProd && world.edge.dnsMode === 'proxied';
  const resp: Resp = { status: 200, headers: [], body: '', latencyMs: 0 };
  header(resp, 'date', 'Tue, 01 Jan 2030 00:00:00 GMT');

  if (proxied) {
    header(resp, 'server', 'pulsegrid-edge');
    // Bot management sees the crawler user agent.
    if (world.edge.botManagement && /crawler|bot/i.test(userAgent)) {
      resp.status = 403;
      header(resp, 'x-pg-bot', 'blocked');
      resp.body = 'Forbidden (bot management)';
      resp.latencyMs = 15;
      return resp;
    }
    for (const rule of world.edge.wafRules) {
      if (rule.mode !== 'block' || rule.fpRate <= 0 || !ruleAppliesTo(rule, path)) continue;
      if (u.searchParams.has('sig') || r1 < rule.fpRate) {
        resp.status = 403;
        header(resp, 'x-pg-waf', `block rule=${rule.id}`);
        resp.body = `Request blocked by WAF rule ${rule.id} (${rule.name})`;
        resp.latencyMs = 12;
        return resp;
      }
    }
    const logRule = world.edge.wafRules.find(
      (rule) =>
        rule.mode === 'log' &&
        rule.fpRate > 0 &&
        ruleAppliesTo(rule, path) &&
        u.searchParams.has('sig'),
    );
    if (logRule) header(resp, 'x-pg-waf', `log rule=${logRule.id} (would block)`);
  } else {
    header(resp, 'server', 'traefik');
  }

  const vary =
    world.edge.varyHandling === 'honor-all' ? 'Accept-Encoding, User-Agent' : 'Accept-Encoding';
  if (isImg) {
    header(resp, 'content-type', 'image/jpeg');
    header(resp, 'vary', vary);
    header(resp, 'cache-control', `public, max-age=${world.edge.imgproxyRule.edgeTtlSec}`);
    if (proxied) {
      const key = imageKeyNormalized(world.edge)
        ? `${host}${path}`
        : `${host}${path}${u.search}${world.edge.varyHandling === 'honor-all' ? ` ua=${userAgent}` : ''}`;
      header(resp, 'x-cache-key', key);
    }
  } else if (isApi) {
    header(resp, 'content-type', 'application/json');
    header(resp, 'cache-control', 'private, no-store');
  } else {
    header(resp, 'content-type', 'text/html; charset=utf-8');
  }

  const hit = proxied && isImg && r2 < imageHitRatio(world.edge);
  if (proxied) {
    header(resp, 'x-cache', isApi ? 'BYPASS' : hit ? 'HIT' : 'MISS');
    header(resp, 'age', hit ? String(Math.floor(unitHash(`${seed}|age`) * 80000) + 30) : '0');
  }
  if (hit) {
    resp.latencyMs = 18 + r1 * 20;
    resp.body = '<binary image, 48213 bytes>';
    return resp;
  }

  // Origin path: L4 LB → Traefik → service.
  const c = world.clusters[env];
  if (servingPods(c.workloads.traefik).length === 0) {
    resp.status = 503;
    resp.body = 'no healthy upstream';
    resp.latencyMs = 5;
    return resp;
  }
  const p99 = m.p99Ms;
  const sample = p99 * (0.25 + 0.75 * r1 ** 3);
  // Sampled at 8x the modeled rate so a learner sees a 504 within a handful of requests.
  const timedOut =
    unitHash(`${seed}|d`) < timeoutFraction(p99, world.edge.originTimeoutSec) * 8 && p99 > 3000;
  if (proxied && timedOut) {
    resp.status = 504;
    resp.headers = resp.headers.filter(([k]) => k !== 'content-type');
    header(resp, 'content-type', 'text/html');
    resp.body = 'Gateway Timeout (origin did not answer within 10 s)';
    resp.latencyMs = world.edge.originTimeoutSec * 1000;
    return resp;
  }
  const failRate = (m.rate5xxPct - m.rate504Pct) / 100;
  if (unitHash(`${seed}|c`) < failRate) {
    resp.status = isApi ? 500 : 502;
    resp.body = isApi ? '{"error":"internal error"}' : 'Bad Gateway';
    resp.latencyMs = sample;
    return resp;
  }
  header(resp, 'x-origin-time', fmtMs(sample));
  resp.latencyMs = sample + (proxied ? 20 : 5);
  resp.body = isImg
    ? '<binary image, 48213 bytes>'
    : isApi
      ? '{"items":[{"id":"post_1042","author":"demo"}],"next":"c2"}'
      : '<!doctype html><title>PulseGrid</title>…';
  return resp;
}

export function curlCommand(ctx: CliContext): CliResult {
  const p: ParsedArgs = ctx.args;
  const url = p.positionals[0];
  if (!url) return fail("curl: try 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg'");
  let u: URL;
  try {
    u = new URL(url.includes('://') ? url : `https://${url}`);
  } catch {
    return fail('curl: (3) URL using bad/illegal format or missing URL');
  }
  const headOnly = p.flags['I'] === true || p.flags['head'] === true;
  const verbose = p.flags['v'] === true || p.flags['verbose'] === true;
  const include = p.flags['i'] === true;
  const maxTime = Number(flagStr(p, 'm', 'max-time') ?? 0) || 0;
  const uaHeader = p.flagList
    .filter(([k]) => k === 'H' || k === 'header')
    .map(([, v]) => String(v))
    .find((h) => /^user-agent:/i.test(h));
  const ua = uaHeader ? uaHeader.split(':').slice(1).join(':').trim() : 'curl/8.9.1';

  const r = simulateRequest(ctx.world, u, ua);
  if ('error' in r) return { lines: lines(`curl: (${r.code}) ${r.error}`, 'err') };
  if (maxTime > 0 && r.latencyMs > maxTime * 1000) {
    return {
      lines: [
        err(
          `curl: (28) Operation timed out after ${maxTime * 1000} milliseconds with 0 bytes received`,
        ),
      ],
    };
  }
  const L: Line[] = [];
  if (verbose) {
    const ips = resolveA(ctx.world, u.hostname) ?? [PRIVATE_IPS.l4LbPrivate];
    L.push(
      muted(`*   Trying ${ips[0]}:443...`),
      muted(`* Connected to ${u.hostname} (${ips[0]}) port 443`),
      muted('* TLS 1.3 handshake complete'),
      muted(`> ${headOnly ? 'HEAD' : 'GET'} ${u.pathname}${u.search} HTTP/2`),
      muted(`> Host: ${u.hostname}`),
      muted(`> User-Agent: ${ua}`),
      muted('>'),
    );
  }
  const statusLine = `HTTP/2 ${r.status}`;
  const tone = r.status >= 500 ? 'err' : r.status >= 400 ? 'warn' : 'out';
  if (headOnly || include || verbose) {
    const pre = verbose ? '< ' : '';
    L.push(
      { text: `${pre}${statusLine}`, tone },
      ...r.headers.map(([k, v]) => out(`${pre}${k}: ${v}`)),
    );
    if (!headOnly) L.push(out(''));
  }
  if (!headOnly) {
    if (r.body.startsWith('<binary'))
      L.push(
        muted(
          'Warning: Binary output can mess up your terminal. Use "--output -" to tell curl to output it anyway.',
        ),
      );
    else L.push(out(r.body));
  }
  if (verbose) L.push(muted(`* time_total: ${fmtMs(r.latencyMs)}`));
  return { lines: L };
}
