/** Output formatting shared by command handlers. */

/** kubectl-style table: columns padded, separated by 3 spaces. */
export function table(headers: string[], rows: (string | number)[][]): string[] {
  const all = [headers, ...rows.map((r) => r.map(String))];
  const widths = headers.map((_, i) => Math.max(...all.map((r) => (r[i] ?? '').length)));
  return all.map((r) =>
    r
      .map((cell, i) => (i === r.length - 1 ? cell : (cell ?? '').padEnd(widths[i] ?? 0)))
      .join('   ')
      .trimEnd(),
  );
}

/** psql-style table. */
export function pgTable(headers: string[], rows: (string | number)[][]): string[] {
  const all = [headers, ...rows.map((r) => r.map(String))];
  const widths = headers.map((_, i) => Math.max(...all.map((r) => (r[i] ?? '').length)));
  const fmt = (r: string[], isHeader: boolean) =>
    ' ' +
    r
      .map((c, i) => {
        const w = widths[i] ?? 0;
        if (isHeader) return c.padStart(Math.floor((w + c.length) / 2)).padEnd(w);
        return /^-?\d+(\.\d+)?$/.test(c) ? c.padStart(w) : c.padEnd(w);
      })
      .join(' | ');
  return [
    fmt(headers, true),
    widths.map((w) => '-'.repeat(w + 2)).join('+'),
    ...rows.map((r) => fmt(r.map(String), false)),
    `(${rows.length} row${rows.length === 1 ? '' : 's'})`,
  ];
}

/** Real seconds per tick, for kube object ages. */
export const SECONDS_PER_TICK = 2;

export function age(ticks: number): string {
  const s = Math.max(0, Math.round(ticks * SECONDS_PER_TICK));
  if (s < 120) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${m % 60 ? `${m % 60}m` : ''}`;
  const d = Math.floor(h / 24);
  return `${d}d${h % 24 ? `${h % 24}h` : ''}`;
}

/** A fictional clock for log timestamps: 2030-01-01T00:00:00Z at tick 0, 2 s per tick. */
const EPOCH_MS = Date.UTC(2030, 0, 1);
export function timestamp(tick: number, offsetMs = 0): string {
  return new Date(EPOCH_MS + tick * SECONDS_PER_TICK * 1000 + offsetMs)
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z');
}

export function relativeTime(ticksAgo: number): string {
  const s = Math.max(0, ticksAgo * SECONDS_PER_TICK);
  if (s < 60) return `${Math.round(s)} seconds ago`;
  if (s < 3600) return `${Math.round(s / 60)} minutes ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hours ago`;
  return `${Math.round(s / 86400)} days ago`;
}

export function fmtMs(ms: number): string {
  return ms >= 1000 ? `${(ms / 1000).toFixed(2)}s` : `${Math.round(ms)}ms`;
}

/** Deterministic pseudo-random number in [0, 1) from a string, for repeatable CLI output. */
export function unitHash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return (h >>> 0) / 4294967296;
}
