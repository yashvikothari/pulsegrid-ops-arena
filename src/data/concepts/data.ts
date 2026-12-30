import type { ConceptDef } from '../../types/content';

export const dataConcepts: ConceptDef[] = [
  {
    id: 'data.zero-trust-path',
    pillar: 'data',
    title: 'Zero-trust path: Teleport → PgBouncer → Stunnel → Postgres',
    mentalModel:
      'Each layer on the way to the database solves one problem. Teleport answers "who are you": tsh login gives you a certificate that expires in hours, so there is no shared password to leak. PgBouncer answers "how many connections": Postgres spends memory per connection, so PgBouncer at 10.50.5.10:6432 keeps a small pool open and hands it out to many clients. Stunnel answers "is the wire private": it wraps the hop to managed Postgres at 10.50.5.20 in TLS. Postgres then only stores and queries data. Break any layer and the request stops there, with a different error.',
    diagram: {
      steps: [
        { id: 'tsh', label: 'Teleport', sub: 'short-lived cert' },
        { id: 'pgbouncer', label: 'PgBouncer', sub: '10.50.5.10:6432 pool' },
        { id: 'stunnel', label: 'Stunnel', sub: 'TLS wrap' },
        { id: 'postgres', label: 'Postgres', sub: '10.50.5.20 managed' },
      ],
      links: ['mTLS cert', 'pooled conn', 'TLS'],
      broken: {
        down: ['tsh'],
        cut: [0],
        sub: { tsh: 'certificate has expired' },
        note: 'With an expired cert the request stops at the first hop. PgBouncer and Postgres never see it.',
      },
    },
    breaks: {
      toggleLabel: 'Let the Teleport certificate expire',
      whatBreaks:
        'psql fails right away with "certificate has expired". The database is healthy and other engineers with fresh certs connect fine.',
      mechanism:
        'Teleport certs carry a short expiry. After it passes, the proxy rejects the client before any SQL traffic is forwarded.',
    },
    check: {
      prompt:
        'Fifty pulse-api pods each open 20 connections. Postgres starts refusing new connections, yet CPU is low. Which layer of the path is meant to fix this?',
      options: [
        {
          id: 'a',
          text: 'Teleport, by issuing shorter certificates.',
          explanation:
            'Teleport controls who may connect and for how long. It does not reduce how many connections the app opens.',
        },
        {
          id: 'b',
          text: 'Stunnel, by adding TLS.',
          explanation:
            'Stunnel encrypts the wire. Each connection still becomes a Postgres backend, so the count stays the same.',
        },
        {
          id: 'c',
          text: 'A bigger Postgres instance.',
          explanation:
            'More memory raises the ceiling a little, but each backend still costs memory. The count of 1000 is the problem, not CPU.',
        },
        {
          id: 'd',
          text: 'PgBouncer, by multiplexing many client connections onto a small server pool.',
          explanation:
            'Correct. PgBouncer lets 1000 client connections share a few dozen real Postgres backends, which is the resource that ran out.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'The symptom is connection count, not speed or access.',
        l2: 'Each Postgres connection is a backend process with its own memory. A pooler keeps a few backends open and reuses them for many clients.',
        l3: {
          text: 'Check the PgBouncer pools and point the app at 10.50.5.10:6432.',
          command: 'psql -c "SHOW POOLS"',
          why: 'SHOW POOLS lists client and server connections per pool, so you can see many clients sharing few servers.',
        },
      },
    },
    links: {
      drills: ['tracer.zero-trust-db', 'cmd.teleport-tunnel', 'tracer.teleport-db-tunnel'],
      missions: ['m5-bloat-hunt'],
    },
  },
  {
    id: 'data.mvcc-bloat',
    pillar: 'data',
    title: 'MVCC, autovacuum, and table bloat',
    mentalModel:
      'Postgres lets readers and writers work at the same time with MVCC. An UPDATE does not change a row in place. It writes a new row version and marks the old one dead, because a running query may still need to see it. A DELETE also just marks rows dead. Dead tuples stay on disk until VACUUM checks that no transaction needs them and frees the space. Autovacuum runs VACUUM in the background when enough rows change. Turn it off on a busy table and dead tuples pile up. Scans read more pages for the same live rows, so queries slow down even though the data did not grow.',
    diagram: {
      steps: [
        { id: 'update', label: 'UPDATE', sub: 'new row version' },
        { id: 'dead', label: 'Old version', sub: 'marked dead' },
        { id: 'vacuum', label: 'Autovacuum', sub: 'frees dead tuples' },
        { id: 'table', label: 'Table pages', sub: 'compact, fast scans' },
      ],
      links: ['leaves', 'cleaned by', 'space reused'],
      broken: {
        down: ['vacuum'],
        cut: [1],
        sub: { dead: 'millions of dead tuples', table: 'bloated, slow scans' },
        note: 'With autovacuum off, dead tuples are never freed and every scan reads them.',
      },
    },
    breaks: {
      toggleLabel: 'Disable autovacuum on a busy table',
      whatBreaks:
        'DB query latency and pulse-api p99 climb slowly over hours. Row counts stay flat but pg_stat_user_tables shows n_dead_tup rising.',
      mechanism:
        'Every update leaves a dead tuple. Without VACUUM nothing reclaims them, so the table grows and sequential and index scans touch more pages.',
    },
    check: {
      prompt:
        'The posts table has 2 million live rows and 9 million dead tuples. Queries on it are slow. What is the most direct fix?',
      options: [
        {
          id: 'a',
          text: 'Run VACUUM on the table and turn autovacuum back on.',
          explanation:
            'Correct. VACUUM frees dead tuples so scans stop reading them, and autovacuum keeps them from piling up again.',
        },
        {
          id: 'b',
          text: 'Add more PgBouncer pool slots.',
          explanation:
            'More connections let more slow queries run at once. Each query still scans the bloated pages.',
        },
        {
          id: 'c',
          text: 'Delete old rows to shrink the table.',
          explanation:
            'Under MVCC a DELETE only marks rows dead. Without VACUUM this adds more dead tuples and makes bloat worse.',
        },
        {
          id: 'd',
          text: 'Restart Postgres to clear the dead rows from memory.',
          explanation:
            'Dead tuples live on disk, not just in memory. A restart drops caches and leaves the bloat in place.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Compare live rows to dead tuples.',
        l2: 'MVCC never overwrites rows in place. Only VACUUM turns dead tuples back into free space.',
        l3: {
          text: 'Confirm the dead tuple count, then run VACUUM on the table.',
          command:
            'psql -c "SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
          why: 'The query shows which table carries the dead tuples. VACUUM posts frees them and scan time drops.',
        },
      },
    },
    links: { drills: ['cmd.pg-bloat'], missions: ['m5-bloat-hunt'] },
  },
  {
    id: 'data.s3-versioning',
    pillar: 'data',
    title: 'S3 versioning and delete markers',
    mentalModel:
      'An S3 key normally maps to one object, so an overwrite or delete loses the old bytes. With versioning Enabled, every write keeps a new version under the same key. A plain delete, including aws s3 rm, removes nothing: it adds a delete marker as the newest version. GET then returns 404 because the newest version is a marker, but the old versions are still stored. To restore, delete the marker by its version id. pulsegrid-media-prod has versioning Enabled, so an rm is recoverable. pulsegrid-media-stage has it Disabled, so the same rm destroys data. Old versions also keep costing storage until a lifecycle rule expires them.',
    diagram: {
      steps: [
        { id: 'rm', label: 'aws s3 rm', sub: 'originals/hero.jpg' },
        { id: 'bucket', label: 'pulsegrid-media-prod', sub: 'versioning Enabled' },
        { id: 'versions', label: 'Versions', sub: 'v1, v2 kept' },
        { id: 'get', label: 'GET hero.jpg', sub: '200 latest version' },
      ],
      links: ['delete request', 'stores', 'read latest'],
      broken: {
        sub: {
          versions: 'delete marker on top, v1, v2 kept',
          get: '404, newest version is a marker',
        },
        note: 'The object looks gone, but the data is still there under older version ids.',
      },
    },
    breaks: {
      toggleLabel: 'Run aws s3 rm on a versioned bucket',
      whatBreaks:
        'Image requests for the key return 404 and img-proxy logs misses. aws s3 ls no longer lists the key, which looks like data loss.',
      mechanism:
        'On a versioned bucket a delete without a version id writes a delete marker. Reads see the marker first, while the earlier versions stay intact.',
    },
    check: {
      prompt:
        'Someone ran aws s3 rm on originals/hero.jpg in pulsegrid-media-prod (versioning Enabled). How do you bring the image back with the least risk?',
      options: [
        {
          id: 'a',
          text: 'Restore it from pulsegrid-backups, because rm deleted the bytes.',
          explanation:
            'On a versioned bucket rm deleted nothing. A backup restore is slower and may be older than the live versions.',
        },
        {
          id: 'b',
          text: 'Upload a copy from a laptop with aws s3 cp.',
          explanation:
            'This adds another version that may not match the original bytes. The real original is still in the bucket.',
        },
        {
          id: 'c',
          text: 'List object versions and delete the delete marker by its version id.',
          explanation:
            'Correct. Removing the marker makes the previous version the newest again, so GET returns the original object.',
        },
        {
          id: 'd',
          text: 'Turn versioning off and on again to reset the key.',
          explanation:
            'Versioning can only be suspended, not removed, and that does not touch existing markers. The key stays hidden.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Check whether the bucket keeps old versions before assuming data is gone.',
        l2: 'With versioning Enabled, a delete is a new version called a delete marker. Remove the marker and the older version is visible again.',
        l3: {
          text: 'List the versions for the key, then delete the delete marker by its version id.',
          command:
            'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/hero.jpg',
          why: 'The output separates Versions from DeleteMarkers. Deleting the marker version id restores the previous version as the latest.',
        },
      },
    },
    links: {
      drills: [
        'blast.s3-versioned-rm',
        'cmd.s3-versions',
        'cmd.s3-lifecycle',
        'tracer.s3-versioned-delete',
        'blast.versioning-suspend',
      ],
      missions: ['m4-storage-bill'],
    },
  },
  {
    id: 'data.opensearch-yellow',
    pillar: 'data',
    title: 'Why single-node OpenSearch is yellow',
    mentalModel:
      'OpenSearch splits each index into primary shards and keeps replica shards as copies. A replica exists to survive a node failure, so OpenSearch refuses to place a replica on the same node as its primary. That copy would die with the same node. PulseGrid runs OpenSearch for search-idx on a single node with 1 replica configured. Every primary is assigned, so reads and writes work, but every replica stays unassigned. Cluster health means: green, all shards placed; yellow, all primaries placed but some replicas not; red, a primary is missing. Here yellow is expected. Fix it by adding a node or setting replicas to 0 and accepting no redundancy.',
    diagram: {
      steps: [
        { id: 'search', label: 'search-idx', sub: 'writes documents' },
        { id: 'primary', label: 'Primary shard', sub: 'node-1, assigned' },
        { id: 'replica', label: 'Replica shard', sub: 'needs a second node' },
      ],
      links: ['index', 'copy to'],
      broken: {
        down: ['replica'],
        cut: [1],
        sub: { replica: 'unassigned: same node as primary' },
        note: 'With one node, replicas have nowhere legal to go, so health is yellow while data still flows.',
      },
    },
    breaks: {
      toggleLabel: 'Run 1 replica on a single node',
      whatBreaks:
        'Cluster health shows yellow and unassigned replica shards. Search and indexing still work. A node loss would still lose data.',
      mechanism:
        'The allocator never puts a replica on the node that holds its primary. With only one node, every replica stays unassigned.',
    },
    check: {
      prompt:
        'The single-node OpenSearch cluster is yellow and search-idx queries work fine. A teammate wants to page someone. What is the right read?',
      options: [
        {
          id: 'a',
          text: 'A primary shard is missing, so some data is lost.',
          explanation:
            'A missing primary makes the cluster red, not yellow. Queries returning full results also show primaries are present.',
        },
        {
          id: 'b',
          text: 'Expected: replicas cannot sit on the same node as their primary. Add a node or set replicas to 0.',
          explanation:
            'Correct. Yellow here is a placement rule, not a fault. Decide between redundancy with a second node or no replicas on purpose.',
        },
        {
          id: 'c',
          text: 'The node is short on heap, so it cannot hold replicas.',
          explanation:
            'Memory pressure is not why replicas stay unassigned here. The same-node rule blocks them even on an idle node.',
        },
        {
          id: 'd',
          text: 'Restart the node so it can place the replicas.',
          explanation:
            'After a restart there is still one node, so the allocator still has no legal place for replicas. Health returns to yellow.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Count the nodes and the configured replicas.',
        l2: 'A replica protects against node loss, so it must live on a different node than its primary. One node means zero legal places for replicas.',
        l3: {
          text: 'Treat yellow as expected on one node. Add a second node for redundancy, or set number_of_replicas to 0 to get green with no copy.',
          why: 'Either change makes every shard assignable. Only the second node actually adds protection against losing the node.',
        },
      },
    },
    links: { drills: [], missions: ['m5-bloat-hunt'] },
  },
];
