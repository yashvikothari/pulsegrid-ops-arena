/** Mission 5: Zero-Trust Bloat Hunt (Teleport DB tunnel, MVCC bloat per database, OpenSearch yellow). */
import { deadRatio } from '../../sim/metrics/data';
import type { ActionLogEntry, World } from '../../sim/world/types';
import type { MissionDef } from '../../types/content';
import { learnerActions, payload } from './helpers';

const DEV = 'pg-dev';
const TABLES_Q =
  'SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC';
const INDEX_Q =
  'SELECT indexrelname, relname, idx_scan FROM pg_stat_user_indexes ORDER BY idx_scan';
const OS = 'kubectl --context=prod exec deploy/search-idx -- curl -s';

const readOn = (w: World, db: string, view: string) =>
  learnerActions(w).some(
    (e) => e.type === 'db/read' && payload(e)['db'] === db && payload(e)['view'] === view,
  );

export const m5: MissionDef<World, ActionLogEntry> = {
  id: 'm5-bloat-hunt',
  number: 5,
  title: 'Zero-Trust Bloat Hunt',
  pillars: ['data'],
  briefing: {
    situation:
      'The shared "PostgresTableBloat" alert fired for feed_events at 41% dead tuples, but the alert has no database label. The prod team swears prod is fine. Separately, OpenSearch has been yellow for three days. Port 5432 is closed to laptops: all database access goes through Teleport.',
    impact:
      'Nobody knows whether prod feed queries are about to slow down, and a yellow search cluster hides real shard failures behind a permanent warning.',
    pages: [
      'ALERT PostgresTableBloat: relname=feed_events dead_pct=41 (db label missing)',
      'ALERT OpenSearchClusterYellow for 3d',
    ],
  },
  parMttrSec: 480,
  faults: [],
  setup(w) {
    const dev = w.data.databases[DEV];
    if (dev) {
      dev.autovacuum = false;
      for (const t of dev.tables)
        if (t.name === 'feed_events') t.deadTup = Math.round(t.liveTup * 0.7);
      dev.indexes = [
        {
          name: 'feed_events_created_idx',
          table: 'feed_events',
          scans: 41_220,
          sizeMb: 1_420,
          bloatPct: 38,
        },
        {
          name: 'feed_events_tmp_backfill_idx',
          table: 'feed_events',
          scans: 0,
          sizeMb: 2_150,
          bloatPct: 12,
        },
      ];
    }
    w.data.opensearch.replicas = 1;
  },
  objectives: [
    {
      id: 'compare',
      label:
        'read table stats for pg-dev and pg-prod, and index stats for pg-dev, through Teleport',
      check: (w) =>
        readOn(w, DEV, 'pg_stat_user_tables') &&
        readOn(w, 'pg-prod', 'pg_stat_user_tables') &&
        readOn(w, DEV, 'pg_stat_user_indexes'),
      hints: {
        l1: 'The alert has no database label. Ask each database directly before you touch anything.',
        l2: 'Laptops cannot reach the data subnet; the security group only lets the Teleport DB agent in. `tsh proxy db` opens a local port that forwards over TLS with your short-lived certificate, so psql connects to localhost.',
        l3: {
          text: 'Log in, open one tunnel per database, and run read-only statistics queries.',
          command: 'tsh proxy db --tunnel --port 15432 pg-dev',
          why: `Then: psql -h localhost -p 15432 -c "${TABLES_Q}". A second tunnel on 15433 for pg-prod shows prod at a few percent dead tuples, so the alert was dev.`,
        },
      },
    },
    {
      id: 'dev-bloat',
      label: 'pg-dev feed_events is under 10% dead tuples, with autovacuum turned back on',
      check: (w) => {
        const dev = w.data.databases[DEV];
        const t = dev?.tables.find((x) => x.name === 'feed_events');
        return !!dev && dev.autovacuum && !!t && deadRatio(t) < 0.1;
      },
      hints: {
        l1: 'Why would dev bloat and prod not? Check how dead tuples get reclaimed.',
        l2: 'Under MVCC every UPDATE and DELETE leaves a dead row version. Autovacuum reclaims them in the background. If it is off for a table, dead tuples only grow. A plain VACUUM reclaims them without blocking reads and writes.',
        l3: {
          text: 'On pg-dev only: re-enable autovacuum on feed_events, then vacuum it once.',
          command: `psql -h localhost -p 15432 -c "ALTER TABLE feed_events SET (autovacuum_enabled = true)"`,
          why: 'Then `VACUUM ANALYZE feed_events`. Turning autovacuum back on stops the bloat from returning; the one-off vacuum clears what built up. VACUUM FULL is not needed and would lock the table.',
        },
      },
    },
    {
      id: 'opensearch',
      label: 'OpenSearch cluster health is green',
      check: (w) => {
        const os = w.data.opensearch;
        return os.nodes > os.replicas;
      },
      hints: {
        l1: 'Ask the cluster why some shards are unassigned.',
        l2: 'OpenSearch never puts a replica on the same node as its primary, because one node failing would lose both. With one node, every replica shard stays unassigned and the cluster is yellow forever.',
        l3: {
          text: 'Set number_of_replicas to 0 for all indices on this single-node cluster.',
          command: `${OS} -X PUT http://opensearch:9200/_settings -H "Content-Type: application/json" -d '{"index":{"number_of_replicas":0}}'`,
          why: 'With no replicas there is nothing to assign, so the cluster turns green. Redundancy now comes from snapshots, not replicas. Adding a second node is the other valid fix.',
        },
      },
    },
  ],
  antiPatterns: [
    {
      id: 'prod-write',
      label: 'Ran maintenance on healthy prod',
      why: 'Prod was fine. Writes during an investigation add load and lock risk for no benefit. Measure first, then change only what is broken.',
      detect: (log) =>
        log.some(
          (e) =>
            (e.type === 'db/vacuum' || e.type === 'db/reindex') &&
            (payload(e)['db'] ?? 'pg-prod') === 'pg-prod',
        ),
    },
    {
      id: 'vacuum-full',
      label: 'Used VACUUM FULL',
      why: 'VACUUM FULL rewrites the table under an ACCESS EXCLUSIVE lock, so every query on it waits. Plain VACUUM reclaims dead tuples without blocking.',
      detect: (log) => log.some((e) => e.type === 'db/vacuum' && payload(e)['full'] === true),
    },
    {
      id: 'deleted-index',
      label: 'Deleted an OpenSearch index to make the cluster green',
      why: 'Deleting data removes the unassigned shards and the documents with them. The problem was the replica setting, not the index.',
      detect: (log) => log.some((e) => e.type === 'opensearch/deleteIndex'),
    },
  ],
  checkpoint: {
    prompt: 'Why did feed_events bloat in dev while the same table in prod stayed healthy?',
    correctId: 'd',
    options: [
      {
        id: 'a',
        text: 'Dev gets more writes than prod.',
        explanation:
          'No. Dev sees a fraction of prod traffic. Without cleanup, even light writes pile up dead tuples.',
      },
      {
        id: 'b',
        text: 'PgBouncer in transaction mode leaks dead tuples in dev.',
        explanation: 'No. Connection pooling does not create or keep row versions.',
      },
      {
        id: 'c',
        text: 'The unused index caused the dead tuples.',
        explanation:
          'An unused index wastes space and slows writes, but dead tuples come from MVCC row versions in the table.',
      },
      {
        id: 'd',
        text: 'Autovacuum was turned off for the dev table, so MVCC dead row versions were never reclaimed; prod autovacuum kept up.',
        explanation:
          'Correct. Every UPDATE leaves a dead version. Autovacuum is the process that reclaims them, and it was off only in dev.',
      },
    ],
    hints: {
      l1: 'Same schema, same table. What differs between the databases?',
      l2: 'Something has to clean up old row versions under MVCC.',
      l3: {
        text: 'Compare autovacuum settings and last_autovacuum.',
        why: 'Dev shows no recent autovacuum; prod does.',
      },
    },
  },
  postmortem: {
    rootCause:
      'A dev migration disabled autovacuum on feed_events, so dead tuples grew without limit. The shared bloat alert had no database label, which made a dev problem look like a prod risk.',
    contributing: [
      'OpenSearch is a single node with number_of_replicas: 1, so replicas could never be assigned and the cluster stayed yellow.',
      'A leftover backfill index on dev (2 GB, never scanned) wasted space.',
      'Direct database access is blocked by design, which is correct, but the runbook did not mention tsh proxy db.',
    ],
    lessons: [
      'Read-only statistics first: pg_stat_user_tables and pg_stat_user_indexes tell you where bloat lives.',
      'Alerts that span environments need an environment label.',
      'On a single-node search cluster, replicas must be 0; protect data with snapshots instead.',
    ],
    creditActions: [
      {
        label: 'Checked index usage with pg_stat_user_indexes',
        match: (e) => e.type === 'db/read' && payload(e)['view'] === 'pg_stat_user_indexes',
      },
      {
        label: 'Asked OpenSearch why shards were unassigned',
        match: (e) => /_cluster\/allocation\/explain/.test(e.raw ?? ''),
      },
    ],
  },
  solutionScript: [
    'tsh login --proxy=teleport.dev.pulsegrid.sim',
    'tsh proxy db --tunnel --port 15432 pg-dev',
    'tsh proxy db --tunnel --port 15433 pg-prod',
    `psql -h localhost -p 15432 -c "${TABLES_Q}"`,
    `psql -h localhost -p 15433 -c "${TABLES_Q}"`,
    `psql -h localhost -p 15432 -c "${INDEX_Q}"`,
    'psql -h localhost -p 15432 -c "ALTER TABLE feed_events SET (autovacuum_enabled = true)"',
    'psql -h localhost -p 15432 -c "VACUUM ANALYZE feed_events"',
    `${OS} http://opensearch:9200/_cluster/allocation/explain`,
    `${OS} -X PUT http://opensearch:9200/_settings -H "Content-Type: application/json" -d '{"index":{"number_of_replicas":0}}'`,
    'tick 3',
  ],
};
