/** Kubernetes resource quantity helpers. CPU in millicores, memory in MiB. */

export function parseCpu(q: string | number): number | null {
  if (typeof q === 'number') return Number.isFinite(q) && q >= 0 ? Math.round(q * 1000) : null;
  const s = q.trim();
  const m = /^(\d+(?:\.\d+)?)(m?)$/.exec(s);
  if (!m) return null;
  const v = Number(m[1]);
  return m[2] === 'm' ? Math.round(v) : Math.round(v * 1000);
}

const MEM_UNITS: Record<string, number> = {
  Ki: 1 / 1024,
  Mi: 1,
  Gi: 1024,
  Ti: 1024 * 1024,
  K: 1000 / 1024 / 1024,
  M: 1_000_000 / 1024 / 1024,
  G: 1_000_000_000 / 1024 / 1024,
};

export function parseMemory(q: string | number): number | null {
  if (typeof q === 'number')
    return Number.isFinite(q) && q >= 0 ? Math.round(q / 1024 / 1024) : null;
  const m = /^(\d+(?:\.\d+)?)(Ki|Mi|Gi|Ti|K|M|G)?$/.exec(q.trim());
  if (!m) return null;
  const unit = m[2];
  const v = Number(m[1]);
  if (!unit) return Math.round(v / 1024 / 1024);
  return Math.round(v * (MEM_UNITS[unit] ?? 1));
}

export function formatCpu(m: number): string {
  if (m >= 1000 && m % 1000 === 0) return String(m / 1000);
  return `${Math.round(m)}m`;
}

export function formatMemory(mi: number): string {
  if (mi >= 1024 && mi % 1024 === 0) return `${mi / 1024}Gi`;
  return `${Math.round(mi)}Mi`;
}
