/**
 * The single source of truth for every synthetic address, hostname, and service name.
 * See .kiro/steering/project-rules.md §3. Other data modules must import from here.
 *
 * Private range: 10.50.0.0/21 (RFC 1918).
 * Public ranges: 203.0.113.0/24 and 198.51.100.0/24 (RFC 5737 documentation ranges).
 */

export const BRAND = 'PulseGrid';

export const ENVS = ['dev', 'stage', 'prod'] as const;
export type EnvId = (typeof ENVS)[number];

export const DOMAINS = {
  prod: 'pulsegrid.sim',
  stage: 'stage.pulsegrid.sim',
  dev: 'dev.pulsegrid.sim',
} as const satisfies Record<EnvId, string>;

/** Allowed base domains. Every hostname in the app must equal one of these or end with `.<base>`. */
export const ALLOWED_BASE_DOMAINS: readonly string[] = [DOMAINS.prod, DOMAINS.stage, DOMAINS.dev];

export const HOSTS = {
  web: 'pulsegrid.sim',
  api: 'api.pulsegrid.sim',
  img: 'img.pulsegrid.sim',
  stageWeb: 'stage.pulsegrid.sim',
  stageApi: 'api.stage.pulsegrid.sim',
  argocd: 'argocd.dev.pulsegrid.sim',
  grafana: 'grafana.dev.pulsegrid.sim',
  teleport: 'teleport.dev.pulsegrid.sim',
  git: 'git.dev.pulsegrid.sim',
} as const;

export const GITOPS_REPO = `${HOSTS.git}/pulsegrid/gitops`;

export const SERVICES = [
  'pulse-web',
  'pulse-api',
  'media-worker',
  'img-proxy',
  'realtime-hub',
  'auth-core',
  'notify-svc',
  'search-idx',
  'events-olap',
] as const;
export type ServiceName = (typeof SERVICES)[number];

export const SERVICE_INFO: Record<ServiceName, { summary: string; port: number }> = {
  'pulse-web': { summary: 'Web frontend (SSR) served behind the CDN', port: 3000 },
  'pulse-api': { summary: 'Public REST API for feed, posts, and profiles', port: 8080 },
  'media-worker': { summary: 'Background transcoding and thumbnail jobs', port: 9000 },
  'img-proxy': { summary: 'On-the-fly image resize, fetches originals from S3', port: 8081 },
  'realtime-hub': { summary: 'Live notifications fan-out over long-lived connections', port: 8090 },
  'auth-core': { summary: 'Login, sessions, and token issuance', port: 8443 },
  'notify-svc': { summary: 'Email and push notification sender', port: 8070 },
  'search-idx': { summary: 'Indexes posts into OpenSearch', port: 8060 },
  'events-olap': { summary: 'Writes product analytics events to ClickHouse', port: 8050 },
};

export const VPC_CIDR = '10.50.0.0/21';

export const SUBNETS = {
  publicEdge: {
    cidr: '10.50.0.0/24',
    label: 'public-edge',
    hosts: 'L4 LB private side, NAT GW, bastion',
  },
  devK3s: { cidr: '10.50.1.0/24', label: 'dev-k3s', hosts: 'dev k3s nodes, ArgoCD' },
  stage: { cidr: '10.50.2.0/24', label: 'stage', hosts: 'stage nodes' },
  prodA: { cidr: '10.50.3.0/24', label: 'prod-a', hosts: 'prod nodes, AZ a' },
  prodB: { cidr: '10.50.4.0/24', label: 'prod-b', hosts: 'prod nodes, AZ b' },
  data: {
    cidr: '10.50.5.0/24',
    label: 'data',
    hosts: 'PgBouncer, Stunnel, Postgres, Redis, ClickHouse, OpenSearch',
  },
  obs: { cidr: '10.50.6.0/24', label: 'obs', hosts: 'Obs-VM' },
  reserved: { cidr: '10.50.7.0/24', label: 'reserved', hosts: 'unused' },
} as const;

export const POD_CIDRS: Record<EnvId, string> = {
  dev: '10.50.1.128/25',
  stage: '10.50.2.128/25',
  prod: '10.50.4.128/25',
};

export const PUBLIC_IPS = {
  cdnEdgeA: '203.0.113.10',
  cdnEdgeB: '203.0.113.11',
  l4Lb: '198.51.100.20',
  natEgress: '198.51.100.30',
  devVmPublic: '198.51.100.31',
  obsVmPublic: '198.51.100.40',
  teleportProxy: '198.51.100.50',
} as const;

export const PRIVATE_IPS = {
  l4LbPrivate: '10.50.0.10',
  natGw: '10.50.0.20',
  bastion: '10.50.0.30',
  argocd: '10.50.1.20',
  pgbouncer: '10.50.5.10',
  stunnel: '10.50.5.11',
  postgres: '10.50.5.20',
  redis: '10.50.5.30',
  clickhouse: '10.50.5.40',
  opensearch: '10.50.5.50',
  obsVm: '10.50.6.10',
} as const;

export const S3_BUCKETS = [
  'pulsegrid-media-prod',
  'pulsegrid-media-stage',
  'pulsegrid-backups',
] as const;
export type BucketName = (typeof S3_BUCKETS)[number];

/** CIDR ranges that every IPv4 literal in content must fall inside. */
export const ALLOWED_IPV4_RANGES: readonly string[] = [
  VPC_CIDR,
  '203.0.113.0/24',
  '198.51.100.0/24',
];

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

export function cidrContains(cidr: string, ip: string): boolean {
  const [base, bitsStr] = cidr.split('/');
  const bits = Number(bitsStr);
  const baseInt = base === undefined ? null : ipv4ToInt(base);
  const ipInt = ipv4ToInt(ip);
  if (baseInt === null || ipInt === null || !Number.isInteger(bits) || bits < 0 || bits > 32) {
    return false;
  }
  const size = 2 ** (32 - bits);
  const start = Math.floor(baseInt / size) * size;
  return ipInt >= start && ipInt < start + size;
}

/** True when an IP or CIDR (network address) sits inside one of the allowed ranges. */
export function isAllowedIp(ipOrCidr: string): boolean {
  const ip = ipOrCidr.split('/')[0] ?? '';
  return ALLOWED_IPV4_RANGES.some((range) => cidrContains(range, ip));
}

export function isAllowedHostname(host: string): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return ALLOWED_BASE_DOMAINS.some((base) => h === base || h.endsWith(`.${base}`));
}
