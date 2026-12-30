/** Postgres MVCC dead-tuple model (design.md §8.3). */
import type { World } from '../world/types';

export const DEAD_GROWTH_PER_TICK = 0.01;
/** pulse-api runs about this many queries per request. */
export const QUERIES_PER_REQUEST = 6;
export const AUTOVACUUM_TRIGGER = 0.05;

export function deadRatio(t: { liveTup: number; deadTup: number }): number {
  const total = t.liveTup + t.deadTup;
  return total > 0 ? t.deadTup / total : 0;
}

/** Per-query latency. Scans read dead row versions too, so cost grows quickly with bloat. */
export function dbLatencyMs(maxDeadRatio: number): number {
  return 4 * (1 + 30 * maxDeadRatio * maxDeadRatio);
}

/** Advances dead tuples one tick. Updates and deletes leave old row versions behind. */
export function advanceTables(w: World): void {
  const dbs = [w.data.postgres, ...Object.values(w.data.databases)];
  for (const db of dbs) {
    for (const t of db.tables) {
      t.deadTup += Math.round(t.liveTup * (db.autovacuum ? 0.0015 : DEAD_GROWTH_PER_TICK));
      if (db.autovacuum && deadRatio(t) > AUTOVACUUM_TRIGGER) {
        t.deadTup = Math.round(t.deadTup * 0.1);
        t.lastAutovacuumTick = w.tick;
      }
    }
  }
}
