/** Fictional wall clock for log lines: 2030-01-01T00:00:00Z at tick 0, 2 s per tick. */
const EPOCH_MS = Date.UTC(2030, 0, 1);
export function timestampFor(tick: number, offsetMs = 0): string {
  return new Date(EPOCH_MS + tick * 2000 + offsetMs).toISOString().replace(/\.\d{3}Z$/, 'Z');
}
