import { isAllowedHostname, isAllowedIp } from '../../src/data/network';

export interface Finding {
  kind: 'ip' | 'domain' | 'secret';
  value: string;
  line: number;
}

const IPV4 = /(?<![\d.])(\d{1,3}(?:\.\d{1,3}){3})(?:\/\d{1,2})?(?![\d.])/g;

/**
 * A hostname followed by `.identifier` is property access in code (for example `data.sim.world`),
 * so it is not treated as a domain.
 *
 * Real-world TLDs that should never appear in content unless allow-listed. Kept short and
 * lowercase-only so property access in code (for example `clusters.dev`) is not flagged.
 */
const REAL_TLDS = ['com', 'net', 'org', 'io', 'cloud', 'ai', 'xyz', 'biz', 'gov', 'edu', 'uk'];
const HOSTNAME = new RegExp(
  String.raw`(?<![\w.-])((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:${REAL_TLDS.join('|')}|sim))(?!\.?[\w-])`,
  'g',
);

/** Tool and API-group names that are taught, not infrastructure (requirements R2.5). */
export const TOOL_DOMAIN_ALLOWLIST = [
  'argoproj.io',
  'k8s.io',
  'kubernetes.io',
  'cilium.io',
  'projectcalico.org',
  'traefik.io',
  'opentelemetry.io',
];

function isAllowlistedToolDomain(host: string): boolean {
  const h = host.toLowerCase();
  return TOOL_DOMAIN_ALLOWLIST.some((d) => h === d || h.endsWith(`.${d}`));
}

const SECRET_PATTERNS: RegExp[] = [
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bsk_(?:live|test)_[A-Za-z0-9]{10,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./,
  /(?:password|passwd|secret|token|api[_-]?key)["']?\s*[:=]\s*["'`][^"'`\s]{6,}["'`]/i,
];

export function scanText(text: string): Finding[] {
  const findings: Finding[] = [];
  const lines = text.split('\n');
  lines.forEach((lineText, i) => {
    const line = i + 1;
    for (const m of lineText.matchAll(IPV4)) {
      const ip = m[1] ?? '';
      if (!isAllowedIp(ip)) findings.push({ kind: 'ip', value: m[0], line });
    }
    for (const m of lineText.matchAll(HOSTNAME)) {
      const host = m[1] ?? '';
      if (!isAllowedHostname(host) && !isAllowlistedToolDomain(host)) {
        findings.push({ kind: 'domain', value: host, line });
      }
    }
    if (!lineText.includes('FAKE') && SECRET_PATTERNS.some((p) => p.test(lineText))) {
      findings.push({ kind: 'secret', value: lineText.trim().slice(0, 80), line });
    }
  });
  return findings;
}
