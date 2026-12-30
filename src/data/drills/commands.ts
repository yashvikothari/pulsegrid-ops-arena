/** Guided Command Logic drills (requirements Appendix D, task 17.3). */
import { baselineValues } from '../../sim/world/baseline';
import { systemCommit } from '../../sim/world/gitOps';
import type { World } from '../../sim/world/types';
import { renderValues, valuesPath } from '../../sim/world/values';
import { reconcileVm } from '../../sim/controllers/vm';
import {
  ANSIBLE_HOST_VARS_PATH,
  BASELINE_UFW,
  OBS_VM,
  renderHostVars,
} from '../../sim/world/opsConfig';
import type { CommandDrill } from '../../types/content';

const API_CURL = 'https://pulsegrid.sim/imgproxy/w_640/hero.jpg';

export const commandDrills: CommandDrill<World>[] = [
  {
    id: 'cmd.oom-restart',
    title: 'Why does this pod keep restarting?',
    goal: 'A media-worker pod in stage has restarted several times. Find out why the container last stopped.',
    context: 'stage',
    pod: { workload: 'media-worker' },
    accepted: ['kubectl --context=stage describe pod <pod>'],
    chips: [
      'kubectl --context=stage get pods -l app=media-worker',
      'kubectl --context=stage logs <pod>',
      'kubectl --context=stage describe pod <pod>',
    ],
    wrong: [
      {
        command: 'kubectl --context=stage logs <pod>',
        why: 'Logs show what the app printed. An OOM kill comes from the kernel, so the app never gets to log it.',
      },
      {
        command: 'kubectl --context=stage get pods -l app=media-worker',
        why: 'get pods shows the restart count, not the reason. You need the container state history.',
      },
      {
        command: 'kubectl --context=stage get pods',
        why: 'get pods shows the restart count, not the reason. You need the container state history.',
      },
      {
        command: 'kubectl --context=stage top pod <any>',
        why: 'top shows current usage, not why the last container stopped.',
      },
    ],
    readOutput:
      'Read "Last State: Terminated, Reason: OOMKilled, Exit Code: 137" and compare memory Requests with Limits. 137 = 128 + 9 (SIGKILL): the kernel killed the process for using more memory than the node or limit allowed.',
    world: { faults: ['stage-mem-overcommit'], ticks: 14 },
    hints: {
      l1: 'You need the container state history, not the app output.',
      l2: 'When a container dies, Kubernetes records why in the pod status (Last State). describe prints it together with requests, limits, and events.',
      l3: {
        text: 'Describe the pod.',
        command: 'kubectl --context=stage describe pod <pod>',
        why: 'describe shows Last State with the termination reason and exit code.',
      },
    },
  },
  {
    id: 'cmd.cdn-cache',
    title: 'Did the CDN serve this from cache?',
    goal: 'Check whether the CDN served an /imgproxy image from cache, and what it used as the cache key.',
    context: 'prod',
    accepted: [
      `curl -I ${API_CURL}`,
      'curl -I https://pulsegrid.sim/imgproxy/<any>',
      'curl -sI https://pulsegrid.sim/imgproxy/<any>',
      'curl -v https://pulsegrid.sim/imgproxy/<any>',
    ],
    chips: [`curl ${API_CURL}`, `curl -I ${API_CURL}`, 'dig +short pulsegrid.sim'],
    wrong: [
      {
        command: 'curl https://pulsegrid.sim/imgproxy/<any>',
        why: 'Without -I curl prints the body (binary image data) and hides the response headers, which is where cache status lives.',
      },
      {
        command: 'dig +short pulsegrid.sim',
        why: 'dig shows where DNS points. It cannot tell you whether a specific object came from cache.',
      },
      {
        command: 'dig pulsegrid.sim',
        why: 'dig shows where DNS points. It cannot tell you whether a specific object came from cache.',
      },
    ],
    readOutput:
      'Read x-cache (HIT or MISS), age (seconds in cache), vary, and x-cache-key. With the broken config the key contains the query string and "ua=curl/…", so every variant is a separate object and a MISS.',
    world: { faults: ['cache-key-explosion'], ticks: 2 },
    hints: {
      l1: 'The answer is in the HTTP response headers.',
      l2: 'CDNs add headers that say whether the edge answered (HIT) or fetched from the origin (MISS) and how long the copy has been cached.',
      l3: {
        text: 'Request only the headers.',
        command: `curl -I ${API_CURL}`,
        why: '-I sends a HEAD request and prints the status line and headers.',
      },
    },
  },
  {
    id: 'cmd.dns-proxied',
    title: 'Proxied or DNS-only?',
    goal: 'Check whether pulsegrid.sim is Proxied through the CDN or DNS-only.',
    context: 'prod',
    accepted: [
      'dig +short pulsegrid.sim',
      'dig pulsegrid.sim',
      'dig pulsegrid.sim A',
      'dig +short pulsegrid.sim A',
    ],
    chips: [
      'dig +short pulsegrid.sim',
      `curl -I https://pulsegrid.sim/`,
      'kubectl get svc -n traefik',
    ],
    wrong: [
      {
        command: 'curl -I https://pulsegrid.sim/<any>',
        why: 'The server header hints at the CDN, but DNS decides where clients connect. Ask DNS directly.',
      },
      {
        command: 'curl -I https://pulsegrid.sim/',
        why: 'The server header hints at the CDN, but DNS decides where clients connect. Ask DNS directly.',
      },
      {
        command: 'kubectl get svc -n traefik',
        why: 'That shows the origin load balancer Service. It says nothing about what public DNS returns.',
      },
    ],
    readOutput:
      'The answer is 203.0.113.10 and 203.0.113.11, the CDN edge addresses, so the record is Proxied. DNS-only would return the L4 load balancer, 198.51.100.20.',
    world: {},
    hints: {
      l1: 'Which IP addresses does the name resolve to?',
      l2: 'A Proxied record returns the CDN edge IPs and hides the origin. A DNS-only record returns the origin load balancer IP.',
      l3: {
        text: 'Resolve the name.',
        command: 'dig +short pulsegrid.sim',
        why: '+short prints only the A records, which you can compare with the known edge and LB addresses.',
      },
    },
  },
  {
    id: 'cmd.argocd-diff',
    title: 'Preview a sync',
    goal: 'pulse-web-prod is OutOfSync after someone scaled it by hand. Preview exactly what ArgoCD will change before you sync.',
    context: 'prod',
    accepted: ['argocd app diff pulse-web-prod'],
    chips: ['argocd app list', 'argocd app sync pulse-web-prod', 'argocd app diff pulse-web-prod'],
    wrong: [
      {
        command: 'argocd app sync pulse-web-prod',
        why: 'sync applies git immediately. You wanted to see the change first.',
      },
      {
        command: 'argocd app get pulse-web-prod',
        why: 'get shows status and a drift summary. diff shows the exact lines that will change.',
      },
      {
        command: 'argocd app list',
        why: 'list shows every app as Synced or OutOfSync, not what differs.',
      },
    ],
    readOutput:
      'Lines starting with - are live in the cluster, lines with + are desired in git. Here -replicaCount: 5 becomes +replicaCount: 3, so a sync scales pulse-web down.',
    world: {
      setup(w) {
        const app = w.argo.apps['pulse-web-prod'];
        if (app) app.selfHeal = false;
        w.clusters.prod.workloads['pulse-web'].replicas = 5;
      },
      ticks: 4,
    },
    hints: {
      l1: 'ArgoCD can compare desired and live state without changing anything.',
      l2: 'OutOfSync means live differs from git. Before reconciling, look at the field-by-field difference.',
      l3: {
        text: 'Diff the app.',
        command: 'argocd app diff pulse-web-prod',
        why: 'diff renders git and live and prints the difference.',
      },
    },
  },
  {
    id: 'cmd.cpu-throttle',
    title: 'Is it CPU-throttled?',
    goal: 'pulse-web in prod got slower after a resources change. Check whether its pods are pinned at their CPU limit (80m).',
    context: 'prod',
    accepted: ['kubectl --context=prod top pod -l app=pulse-web', 'kubectl --context=prod top pod'],
    chips: [
      'kubectl --context=prod get pods -l app=pulse-web',
      'kubectl --context=prod top pod -l app=pulse-web',
      'kubectl --context=prod top node',
    ],
    wrong: [
      {
        command: 'kubectl --context=prod get pods -l app=pulse-web',
        why: 'The pods are Running and Ready. Throttling slows a container down; it does not crash it.',
      },
      {
        command: 'kubectl --context=prod top node',
        why: 'Nodes have plenty of spare CPU. Throttling is a per-container limit, so look at pods.',
      },
      {
        command: 'kubectl --context=prod logs <any>',
        why: 'Throttled apps rarely log anything about it. The kernel just gives them less CPU time.',
      },
    ],
    readOutput:
      'Every pulse-web pod shows CPU(cores) at 80m, exactly the limit. Demand is higher, so the kernel CFS quota pauses the container each period and latency rises. Raise the limit (in values.yaml) or add replicas.',
    world: {
      setup(w) {
        const v = baselineValues('pulse-web', 'prod');
        v.resources = { ...v.resources, cpuReqM: 50, cpuLimM: 80 };
        systemCommit(
          w,
          { [valuesPath('pulse-web', 'prod')]: renderValues('pulse-web', 'prod', v) },
          'perf(pulse-web): trim CPU to save cost',
        );
      },
      ticks: 8,
    },
    hints: {
      l1: 'Compare actual CPU use with the limit.',
      l2: 'A CPU limit is enforced by throttling. A container at its limit shows usage flat at exactly that number.',
      l3: {
        text: 'Check live usage for pulse-web pods.',
        command: 'kubectl --context=prod top pod -l app=pulse-web',
        why: 'top shows current CPU per pod, which you compare with the 80m limit.',
      },
    },
  },
  {
    id: 'cmd.pg-bloat',
    title: 'Find the bloated tables',
    goal: 'Autovacuum has been off. Find which Postgres tables carry the most dead tuples. You are already logged in with tsh.',
    context: 'prod',
    accepted: [
      'psql -c "SELECT relname, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
      'psql -c "SELECT relname, n_live_tup, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
    ],
    chips: [
      'psql -c "SHOW POOLS"',
      'psql -c "SELECT state, count(*) FROM pg_stat_activity GROUP BY state"',
      'psql -c "SELECT relname, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
    ],
    wrong: [
      {
        command: 'psql -c "SHOW POOLS"',
        why: 'SHOW POOLS describes PgBouncer connection pools. Bloat lives in table statistics.',
      },
      {
        command: 'psql -c "SELECT state, count(*) FROM pg_stat_activity GROUP BY state"',
        why: 'pg_stat_activity lists connections and queries, not dead row versions.',
      },
      {
        command: 'psql -c "SHOW autovacuum"',
        why: 'That tells you autovacuum is off, which you already know. It does not say which tables are bloated.',
      },
    ],
    readOutput:
      'n_dead_tup counts old row versions MVCC left behind. feed_events and posts lead the list; dead_pct shows how much of each table is garbage that scans still read.',
    world: {
      faults: ['postgres-autovacuum-off'],
      setup(w) {
        w.session.tshLoggedIn = true;
        w.session.tshExpiresTick = w.tick + 360;
        w.session.tshDb = 'pg-prod';
      },
      ticks: 20,
    },
    hints: {
      l1: 'Postgres keeps per-table statistics in a system view.',
      l2: 'Each UPDATE or DELETE leaves a dead tuple. pg_stat_user_tables counts them per table as n_dead_tup.',
      l3: {
        text: 'Query the table statistics, sorted by dead tuples.',
        command:
          'psql -c "SELECT relname, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"',
        why: 'Sorting by n_dead_tup puts the worst tables first.',
      },
    },
  },
  {
    id: 'cmd.s3-versions',
    title: 'Recover a deleted object',
    goal: 'Someone ran aws s3 rm on originals/hero.jpg in pulsegrid-media-prod. List its versions so you can recover it.',
    context: 'prod',
    accepted: [
      'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix <any>',
      'aws s3api list-object-versions --bucket pulsegrid-media-prod',
    ],
    chips: [
      'aws s3 ls s3://pulsegrid-media-prod/originals/',
      'aws s3api get-bucket-versioning --bucket pulsegrid-media-prod',
      'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/hero.jpg',
    ],
    wrong: [
      {
        command: 'aws s3 ls s3://pulsegrid-media-prod/<any>',
        why: 'ls hides objects whose latest version is a delete marker, so the file looks gone.',
      },
      {
        command: 'aws s3 ls s3://pulsegrid-media-prod/<any> --recursive',
        why: 'ls hides objects whose latest version is a delete marker, so the file looks gone.',
      },
      {
        command: 'aws s3api get-bucket-versioning --bucket pulsegrid-media-prod',
        why: 'That confirms versioning is Enabled, which is good news, but it does not list the versions.',
      },
    ],
    readOutput:
      'DeleteMarkers has the newest entry with IsLatest: true. Versions still holds the real object. Deleting the delete marker (aws s3api delete-object --version-id <marker>) brings the file back.',
    world: {
      setup(w) {
        w.data.s3['pulsegrid-media-prod'].objects['originals/hero.jpg']?.unshift({
          versionId: 'dmFAKEhero01',
          size: 0,
          tick: w.tick,
          isDeleteMarker: true,
        });
      },
    },
    hints: {
      l1: 'With versioning on, delete does not erase anything.',
      l2: 'A delete on a versioned bucket adds a delete marker as the newest version. The old versions are still stored.',
      l3: {
        text: 'List object versions for that key.',
        command:
          'aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix originals/hero.jpg',
        why: 'list-object-versions shows both real versions and delete markers.',
      },
    },
  },
  {
    id: 'cmd.rollout-stuck',
    title: 'Why is the rollout not finishing?',
    goal: 'A new pulse-api release in prod was pushed, but users still get the old version. Find out what the rollout is waiting for.',
    context: 'prod',
    accepted: [
      'kubectl argo rollouts get rollout pulse-api --context=prod',
      'kubectl argo rollouts status pulse-api --context=prod',
    ],
    chips: [
      'kubectl --context=prod get pods -l app=pulse-api',
      'kubectl --context=prod rollout status deploy/pulse-api',
      'kubectl argo rollouts get rollout pulse-api --context=prod',
    ],
    wrong: [
      {
        command: 'kubectl --context=prod rollout status deploy/pulse-api',
        why: 'kubectl rollout works on Deployments. pulse-api in prod is an Argo Rollout, so use the plugin.',
      },
      {
        command: 'kubectl --context=prod get pods -l app=pulse-api',
        why: 'All six pods are Running. The rollout is not failing; it is waiting for someone.',
      },
      {
        command: 'argocd app get pulse-api-prod',
        why: 'ArgoCD shows Synced and Suspended. The reason lives in the Rollout status.',
      },
    ],
    readOutput:
      'Status ॥ Paused with Message BlueGreenPause, a preview ReplicaSet running the new tag, and AutoPromotion disabled. It needs a promote.',
    world: {
      setup(w) {
        const v = baselineValues('pulse-api', 'prod');
        v.image.tag = 'v2.4.2';
        systemCommit(
          w,
          { [valuesPath('pulse-api', 'prod')]: renderValues('pulse-api', 'prod', v) },
          'ci: bump pulse-api prod to v2.4.2',
          'ci-bot <ci@dev.pulsegrid.sim>',
        );
      },
      ticks: 6,
    },
    hints: {
      l1: 'pulse-api in prod is not a Deployment.',
      l2: 'A Blue-Green rollout with manual promotion runs the preview next to the active version and then pauses.',
      l3: {
        text: 'Inspect the Rollout.',
        command: 'kubectl argo rollouts get rollout pulse-api --context=prod',
        why: 'It shows the phase, the pause reason, and both ReplicaSets.',
      },
    },
  },
  {
    id: 'cmd.s3-lifecycle',
    title: 'Do old backup versions ever expire?',
    goal: 'pulsegrid-backups is versioned and keeps growing. Check which lifecycle rules the bucket has.',
    context: 'prod',
    accepted: ['aws s3api get-bucket-lifecycle-configuration --bucket pulsegrid-backups'],
    chips: [
      'aws s3 ls s3://pulsegrid-backups/ --recursive --summarize',
      'aws s3api get-bucket-versioning --bucket pulsegrid-backups',
      'aws s3api get-bucket-lifecycle-configuration --bucket pulsegrid-backups',
    ],
    wrong: [
      {
        command: 'aws s3 ls s3://pulsegrid-backups/ --recursive --summarize',
        why: 'ls only counts current versions, so it hides exactly the data that is growing.',
      },
      {
        command: 'aws s3api get-bucket-versioning --bucket pulsegrid-backups',
        why: 'That confirms versioning is Enabled, which explains why deletes keep data, but not whether anything ever expires it.',
      },
    ],
    readOutput:
      'The only rule is Expiration.ExpiredObjectDeleteMarker. There is no NoncurrentVersionExpiration, so every version made noncurrent by a delete is kept, and billed, forever.',
    world: {
      setup(w) {
        w.data.s3['pulsegrid-backups'].lifecycle = {
          noncurrentDays: null,
          expiredObjectDeleteMarker: true,
        };
        w.data.s3['pulsegrid-backups'].archive = {
          noncurrentVersions: 900_000,
          noncurrentGb: 1_900,
          deleteMarkers: 300_000,
        };
      },
    },
    hints: {
      l1: 'Deletes on a versioned bucket do not free space. Something else has to.',
      l2: 'Lifecycle rules run inside S3. NoncurrentVersionExpiration removes old versions after N days; ExpiredObjectDeleteMarker only cleans up markers with nothing left behind them.',
      l3: {
        text: 'Read the lifecycle configuration.',
        command: 'aws s3api get-bucket-lifecycle-configuration --bucket pulsegrid-backups',
        why: 'It lists every rule, so you can see whether noncurrent versions are ever expired.',
      },
    },
  },
  {
    id: 'cmd.teleport-tunnel',
    title: 'Open a database tunnel',
    goal: 'You are logged in to Teleport. Open local port 15432 so a desktop SQL client (or psql -h localhost) can reach pg-dev.',
    context: 'prod',
    accepted: ['tsh proxy db --tunnel --port 15432 pg-dev'],
    chips: [
      'psql -h 10.50.5.20 -p 5432 -c "SELECT 1"',
      'tsh db login pg-dev',
      'tsh proxy db --tunnel --port 15432 pg-dev',
    ],
    wrong: [
      {
        command: 'psql -h 10.50.5.20 -p 5432 -c "SELECT 1"',
        why: 'The security group only lets the Teleport DB agent on the bastion reach Postgres. A laptop connection to 5432 times out by design.',
      },
      {
        command: 'tsh db login pg-dev',
        why: 'db login fetches a database certificate for tsh, but it opens no local port for other clients to use.',
      },
    ],
    readOutput:
      'The output says the tunnel listens on localhost:15432. Traffic goes over TLS with your short-lived certificate to the Teleport proxy, then to the DB agent on the bastion, then PgBouncer. No password is involved.',
    world: {
      setup(w) {
        w.session.tshLoggedIn = true;
        w.session.tshExpiresTick = w.tick + 360;
      },
    },
    hints: {
      l1: 'The client needs a local address. Which tsh command creates one?',
      l2: 'Teleport can run a local listener that forwards to a database through its proxy, adding your certificate on the way.',
      l3: {
        text: 'Start an authenticated tunnel.',
        command: 'tsh proxy db --tunnel --port 15432 pg-dev',
        why: '--tunnel makes tsh handle TLS and the certificate, so the client only sees localhost.',
      },
    },
  },
  {
    id: 'cmd.tsdb-status',
    title: 'Which metrics own the series?',
    goal: 'Prometheus on obs-vm-01 keeps far fewer days than its 180d setting. Find which metric names hold the most series.',
    context: 'prod',
    accepted: [
      'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
      'tsh ssh obs-vm-01 -- curl localhost:9090/api/v1/status/tsdb',
      'tsh ssh obs-vm-01 -- curl -s http://localhost:9090/api/v1/status/tsdb',
    ],
    chips: [
      'docker inspect prometheus',
      'docker logs prometheus --tail 20',
      'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
    ],
    wrong: [
      {
        command: 'docker inspect prometheus',
        why: 'inspect shows the retention flags, which you already know. It says nothing about which metrics fill the disk.',
      },
      {
        command: 'docker logs prometheus --tail 20',
        why: 'The logs say the size limit deleted blocks, but not which metric names caused it.',
      },
    ],
    readOutput:
      'seriesCountByMetricName is sorted by series. apiserver_request_duration_seconds_bucket and traces_spanmetrics_duration_seconds_bucket hold most of the 2.1 million series, so they fill the 80GB cap in about 25 days.',
    world: {
      setup(w) {
        w.session.tshLoggedIn = true;
        w.session.tshExpiresTick = w.tick + 360;
        const p = w.obs.prometheus;
        p.sizeCapGb = 80;
        p.timeCapDays = 180;
        p.families = [
          { name: 'apiserver_request_duration_seconds_bucket', series: 1_200_000 },
          { name: 'traces_spanmetrics_duration_seconds_bucket', series: 750_000 },
        ];
        p.series = p.baselineSeries + 1_950_000;
      },
    },
    hints: {
      l1: 'Prometheus can report its own index statistics over HTTP.',
      l2: 'Disk use per day grows with series count. The TSDB status API shows series per metric name.',
      l3: {
        text: 'Query the TSDB status API on the VM.',
        command: 'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
        why: 'The top entries are the ones to drop or reduce.',
      },
    },
  },
  {
    id: 'cmd.reconcile-log',
    title: 'Who removed my firewall rule?',
    goal: 'You added a UFW rule on obs-vm-01 by hand an hour ago and it is gone. Find what removed it.',
    context: 'prod',
    accepted: [
      'tsh ssh obs-vm-01 -- tail -n 20 /var/log/ansible/reconcile.log',
      'tsh ssh obs-vm-01 -- tail /var/log/ansible/reconcile.log',
      'tsh ssh obs-vm-01 -- cat /var/log/ansible/reconcile.log',
    ],
    chips: [
      'tsh ssh obs-vm-01 -- sudo ufw status',
      'tsh ssh obs-vm-01 -- systemctl status ansible-reconcile',
      'tsh ssh obs-vm-01 -- tail -n 20 /var/log/ansible/reconcile.log',
    ],
    wrong: [
      {
        command: 'tsh ssh obs-vm-01 -- sudo ufw status',
        why: 'That confirms the rule is gone, not what removed it.',
      },
      {
        command: 'tsh ssh obs-vm-01 -- systemctl status ansible-reconcile',
        why: 'Close: it shows the reconcile timer ran recently. The log shows what that run changed.',
      },
    ],
    readOutput:
      'The ufw task line says "ufw reset to 5 rule(s) from git; removed rules not in git: 4317/tcp from 10.50.2.0/24". The reconcile loop makes the VM match git, so the rule has to be committed to ops/ansible/host_vars/obs-vm-01.yml.',
    world: {
      setup(w) {
        w.session.tshLoggedIn = true;
        w.session.tshExpiresTick = w.tick + 360;
        // git never had the stage rule; it was added by hand on the host, then reconcile ran.
        systemCommit(
          w,
          {
            [ANSIBLE_HOST_VARS_PATH]: renderHostVars(
              BASELINE_UFW.filter((r) => r.from !== '10.50.2.0/24'),
            ),
          },
          'chore(ansible): tidy obs-vm-01 ufw rules',
        );
        reconcileVm(w, OBS_VM);
      },
      ticks: 1,
    },
    hints: {
      l1: 'Something on that host runs on a schedule and changes UFW.',
      l2: 'Configuration management converges the host to git. Its log records every change it makes, including rules it removes.',
      l3: {
        text: 'Read the end of the reconcile log.',
        command: 'tsh ssh obs-vm-01 -- tail -n 20 /var/log/ansible/reconcile.log',
        why: 'The ufw task lists the hand-made rules it removed.',
      },
    },
  },
];
