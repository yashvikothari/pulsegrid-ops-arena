import type { TracerScenario } from '../../types/content';

export const tracerScenarios: TracerScenario[] = [
  {
    id: 'tracer.https-api',
    title: 'HTTPS API call',
    request: 'A phone app calls GET https://api.pulsegrid.sim/api/v1/feed to load the home feed.',
    variants: [
      {
        id: 'main',
        label: 'API request',
        path: ['user', 'dns', 'cdn', 'l4', 'traefik', 'svc', 'pod'],
      },
    ],
    hops: {
      user: {
        label: 'User device',
        explain:
          'The app builds the HTTPS request. It only knows a hostname, so it must find an IP first.',
      },
      dns: {
        label: 'DNS resolver',
        explain:
          'The resolver turns api.pulsegrid.sim into a CDN edge IP (203.0.113.10) because the record is Proxied.',
      },
      cdn: {
        label: 'CDN/WAF edge',
        explain:
          'The edge terminates TLS so it can read the request, runs WAF rules, and forwards the API call to the origin because API responses are not cached.',
      },
      l4: {
        label: 'L4 load balancer',
        explain:
          'The LB at 198.51.100.20 accepts the TCP connection and passes it through to a Traefik node. It sees only IP and port.',
      },
      traefik: {
        label: 'Traefik ingress',
        explain:
          'Traefik terminates TLS again, reads the Host header and the /api path, and picks the pulse-api route.',
      },
      svc: {
        label: 'pulse-api Service',
        explain:
          'The Service is a stable virtual IP. It load-balances to the healthy pods that match its selector.',
      },
      pod: {
        label: 'pulse-api Pod',
        explain: 'The container on port 8080 runs the handler and builds the feed response.',
      },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
      redis: {
        label: 'Redis',
        explain: 'In-memory cache used by pulse-api after the request arrives.',
      },
      argocd: { label: 'ArgoCD', explain: 'Syncs manifests from Git into the clusters.' },
      sg: {
        label: 'Security Group',
        explain: 'A stateful firewall rule set attached to network interfaces.',
      },
    },
    distractors: [
      {
        hop: 'nat',
        feedback:
          'The NAT gateway only carries traffic leaving private subnets. Inbound requests arrive through the load balancer.',
      },
      {
        hop: 'redis',
        feedback:
          'Redis is not a network hop. The pod may read from Redis while building the response, but the request never passes through it on the way in.',
      },
      {
        hop: 'argocd',
        feedback:
          'ArgoCD is a deploy tool. It writes manifests to the cluster API and never sits in the path of user traffic.',
      },
      {
        hop: 'sg',
        feedback:
          'A Security Group is a filter on a network interface, not a place a packet travels to. It allows or drops traffic at the LB and nodes, but it does not forward anything.',
      },
    ],
    wrongOrderFeedback: {
      cdn: 'The device does not know where the edge is yet. It needs an IP from DNS first.',
      l4: 'With a Proxied record, users connect to the CDN edge, not to the LB. The edge forwards to the LB.',
      traefik: 'Traefik sits behind the L4 load balancer. The LB accepts the TCP connection first.',
      svc: 'A Service is only reachable inside the cluster. Traefik must route the request to it first.',
      pod: 'Traffic reaches a pod through its Service, which picks one healthy pod from many.',
    },
    hints: {
      l1: 'Start from the device. What does it need before it can open a connection?',
      l2: 'Each layer exists for one job: DNS gives an IP, the edge filters and caches, the L4 LB spreads TCP connections, Traefik routes by Host and path, the Service picks a pod.',
      l3: {
        text: 'User → DNS → CDN/WAF edge → L4 LB → Traefik → pulse-api Service → pulse-api Pod.',
        command: 'dig +short api.pulsegrid.sim',
        why: 'dig returns the edge IP, which proves the user talks to the CDN first. Every later hop only knows how to reach the next one inward.',
      },
    },
  },
  {
    id: 'tracer.cdn-image',
    title: 'Cached image: HIT and MISS',
    request:
      'A browser loads https://img.pulsegrid.sim/media/hero.jpg, once when the edge has it cached and once when it does not.',
    variants: [
      { id: 'hit', label: 'Cache HIT', path: ['user', 'dns', 'cdn-hit'] },
      {
        id: 'miss',
        label: 'Cache MISS',
        path: ['user', 'dns', 'cdn-miss', 'l4', 'traefik', 'img-proxy', 's3', 'cdn-store'],
      },
    ],
    hops: {
      user: { label: 'Browser', explain: 'The browser asks for the image by hostname.' },
      dns: {
        label: 'DNS resolver',
        explain:
          'The Proxied record for img.pulsegrid.sim returns a CDN edge IP, so the browser connects to the edge.',
      },
      'cdn-hit': {
        label: 'CDN edge (HIT)',
        explain:
          'The edge finds a fresh copy under this cache key and returns it right away. The origin does no work.',
      },
      'cdn-miss': {
        label: 'CDN edge (MISS)',
        explain:
          'The edge has no fresh copy for this cache key, so it must fetch the image from the origin.',
      },
      l4: {
        label: 'L4 load balancer',
        explain: 'The LB accepts the edge connection and passes the TCP stream to a Traefik node.',
      },
      traefik: {
        label: 'Traefik ingress',
        explain:
          'Traefik matches the image host and path and routes the request to the img-proxy Service.',
      },
      'img-proxy': {
        label: 'img-proxy Pod',
        explain: 'img-proxy needs the original file, so it asks S3 for it before it can resize.',
      },
      s3: {
        label: 'S3 bucket',
        explain:
          'pulsegrid-media-prod returns the original object. img-proxy resizes it and sends it back up the chain.',
      },
      'cdn-store': {
        label: 'CDN edge (store)',
        explain:
          'The response flows back to the edge, which stores it under the cache key and serves it. The next request is a HIT.',
      },
      redis: { label: 'Redis', explain: 'In-memory key-value store for app data.' },
      opensearch: { label: 'OpenSearch', explain: 'Search index for posts.' },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
    },
    distractors: [
      {
        hop: 'redis',
        feedback:
          'Redis holds app data such as sessions, not image bytes. The image cache lives at the CDN edge, close to the user.',
      },
      {
        hop: 'opensearch',
        feedback:
          'OpenSearch indexes post text for search. It does not store or serve image files.',
      },
      {
        hop: 'nat',
        feedback:
          'The NAT gateway is for traffic leaving private subnets. The image request comes in through the LB, and img-proxy reads S3 privately.',
      },
    ],
    wrongOrderFeedback: {
      'cdn-hit': 'The browser needs the edge IP from DNS before it can ask the edge anything.',
      'cdn-miss': 'The browser needs the edge IP from DNS before the edge can look in its cache.',
      l4: 'The edge only goes to the origin after it checks its cache. The LB is never the first stop for a Proxied host.',
      traefik: 'Traefik sits behind the L4 load balancer. The LB accepts the TCP connection first.',
      'img-proxy': 'img-proxy runs inside the cluster. Traefik must route the request to it first.',
      s3: 'S3 is never called by the edge directly here. img-proxy fetches the original only after it gets the request.',
      'cdn-store': 'The edge can only store the image after the origin has sent it back.',
    },
    hints: {
      l1: 'Trace the HIT first. Where is the closest copy of the image?',
      l2: 'A CDN keeps copies near users. On a HIT the edge answers alone. On a MISS it fetches from the origin, and the response travels back through the edge, which saves it for next time.',
      l3: {
        text: 'HIT: Browser → DNS → CDN edge (HIT). MISS: Browser → DNS → CDN edge (MISS) → L4 LB → Traefik → img-proxy → S3 → CDN edge (store).',
        command: 'curl -I https://img.pulsegrid.sim/media/hero.jpg',
        why: 'The x-cache header shows HIT or MISS. On a MISS the edge must walk the whole origin path and then cache the result.',
      },
    },
  },
  {
    id: 'tracer.imgproxy-rule',
    title: '/imgproxy edge rule',
    request:
      'A browser requests https://pulsegrid.sim/imgproxy/w_640/hero.jpg?utm_source=mail, which the CDN has not cached yet.',
    variants: [
      {
        id: 'main',
        label: 'Edge rule path',
        path: ['user', 'dns', 'cdn-rule', 'l4', 'traefik', 'img-proxy', 's3-vpce'],
      },
    ],
    hops: {
      user: {
        label: 'Browser',
        explain: 'The browser asks for a resized image on the main site host.',
      },
      dns: {
        label: 'DNS resolver',
        explain: 'pulsegrid.sim is Proxied, so DNS returns a CDN edge IP.',
      },
      'cdn-rule': {
        label: 'CDN rule /imgproxy/*',
        explain:
          'The edge rule matches /imgproxy/* and normalizes the cache key by dropping tracking query strings, so one image has one cache entry.',
      },
      l4: {
        label: 'L4 load balancer',
        explain: 'The LB passes the TCP connection from the edge to a Traefik node.',
      },
      traefik: {
        label: 'Traefik ingress',
        explain: 'Traefik matches the /imgproxy path prefix and routes to img-proxy.',
      },
      'img-proxy': {
        label: 'img-proxy Pod',
        explain: 'img-proxy reads w_640 from the path and fetches the original to resize it.',
      },
      's3-vpce': {
        label: 'S3 via VPC endpoint',
        explain:
          'The S3 gateway endpoint keeps the call inside the VPC, so it needs no NAT and pays no internet egress.',
      },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
      sg: {
        label: 'Security Group',
        explain: 'A stateful firewall rule set attached to network interfaces.',
      },
      'prom-scrape': {
        label: 'Prometheus scrape target',
        explain: 'The /metrics endpoint that Prometheus pulls from every interval.',
      },
    },
    distractors: [
      {
        hop: 'nat',
        feedback:
          'img-proxy reaches S3 through the VPC endpoint, which is a private route. Sending it through the NAT gateway would add cost and a single point of failure.',
      },
      {
        hop: 'sg',
        feedback:
          'A Security Group only allows or drops packets on an interface. It is a filter, not a hop the request travels to.',
      },
      {
        hop: 'prom-scrape',
        feedback:
          'A scrape target is where Prometheus pulls metrics from. User requests never go to it, and it does not serve images.',
      },
    ],
    wrongOrderFeedback: {
      'cdn-rule':
        'The browser must resolve pulsegrid.sim to an edge IP before any edge rule can run.',
      l4: 'Edge rules run before the request leaves the edge. The L4 LB only sees traffic the edge forwards.',
      traefik: 'Traefik sits behind the L4 load balancer. The LB accepts the TCP connection first.',
      'img-proxy': 'img-proxy is inside the cluster. Traefik must route /imgproxy to it first.',
      's3-vpce': 'S3 only gets a call once img-proxy knows which original to fetch.',
    },
    hints: {
      l1: 'Look at what the edge does with the URL before it forwards anything.',
      l2: 'A cache key is built from the URL. Extra query strings make new keys and new misses, so the edge rule strips them. Inside the VPC, a gateway endpoint gives a private route to S3.',
      l3: {
        text: 'Browser → DNS → CDN rule /imgproxy/* (normalized key) → L4 LB → Traefik → img-proxy → S3 via VPC endpoint.',
        command: 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
        why: 'The response headers show the edge rule and cache status. The rest of the path follows the same origin chain as any MISS.',
      },
    },
  },
  {
    id: 'tracer.zero-trust-db',
    title: 'Zero-trust DB query',
    request:
      'An on-call engineer runs a read query against the prod Postgres database from a laptop.',
    variants: [
      {
        id: 'main',
        label: 'DB session',
        path: ['laptop', 'tsh-login', 'db-agent', 'pgbouncer', 'stunnel', 'postgres'],
      },
    ],
    hops: {
      laptop: {
        label: 'Engineer laptop',
        explain:
          'The laptop holds no database password. It has to prove who the engineer is first.',
      },
      'tsh-login': {
        label: 'tsh login (Teleport proxy)',
        explain:
          'The Teleport proxy at teleport.dev.pulsegrid.sim checks SSO and issues a short-lived certificate, so access expires on its own.',
      },
      'db-agent': {
        label: 'Teleport DB agent (bastion)',
        explain:
          'The agent on the bastion checks the certificate and role, logs the session, and opens a connection into the private data subnet.',
      },
      pgbouncer: {
        label: 'PgBouncer',
        explain:
          'PgBouncer at 10.50.5.10:6432 reuses a small pool of server connections, so many clients do not exhaust Postgres.',
      },
      stunnel: {
        label: 'Stunnel (TLS)',
        explain:
          'Stunnel wraps the pooled connection in TLS, so data to the managed database is encrypted in transit.',
      },
      postgres: {
        label: 'Managed Postgres',
        explain:
          'Postgres at 10.50.5.20 runs the query and returns rows back along the same chain.',
      },
      l4: {
        label: 'L4 load balancer',
        explain: 'Public entry point for user web and API traffic.',
      },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
      redis: { label: 'Redis', explain: 'In-memory key-value store for sessions and caches.' },
    },
    distractors: [
      {
        hop: 'l4',
        feedback:
          'The L4 LB carries public user traffic to Traefik. Engineers reach the database through Teleport, never through the public web entry point.',
      },
      {
        hop: 'nat',
        feedback:
          'The NAT gateway only carries traffic leaving private subnets. It cannot accept an inbound connection from a laptop.',
      },
      {
        hop: 'redis',
        feedback: 'Redis is a separate data store. A Postgres query does not pass through it.',
      },
    ],
    wrongOrderFeedback: {
      'db-agent':
        'The agent rejects connections without a valid certificate. Run tsh login first to get one.',
      pgbouncer:
        'PgBouncer sits in the private data subnet. Only the Teleport agent on the bastion can reach it.',
      stunnel:
        'Stunnel encrypts the connection PgBouncer opens to Postgres, so the pool comes first.',
      postgres:
        'Nobody talks to Postgres directly. Connections go through the pool and the TLS tunnel.',
    },
    hints: {
      l1: 'Zero trust means identity first. What does the laptop need before any network hop will accept it?',
      l2: 'Teleport replaces long-lived passwords with short-lived certificates. The agent inside the network checks them, then the pooler and the TLS tunnel sit in front of the database.',
      l3: {
        text: 'Laptop → tsh login (Teleport proxy cert) → Teleport DB agent on bastion → PgBouncer → Stunnel (TLS) → Managed Postgres.',
        command: 'tsh login --proxy=teleport.dev.pulsegrid.sim',
        why: 'The login gets the short-lived certificate. Each later hop trusts the one before it and is only reachable from inside the private network.',
      },
    },
  },
  {
    id: 'tracer.otlp-pipeline',
    title: 'OTLP telemetry pipeline',
    request:
      'A slow pulse-api request produces a trace span, and an engineer later finds it in Grafana.',
    variants: [
      {
        id: 'main',
        label: 'Trace path',
        path: ['sdk', 'collector', 'tail-sampling', 'tempo', 'grafana'],
      },
    ],
    hops: {
      sdk: {
        label: 'pulse-api OTel SDK',
        explain: 'The SDK in the app records spans, metrics, and logs and exports them over OTLP.',
      },
      collector: {
        label: 'OTel Collector (Obs-VM)',
        explain:
          'The Collector on the Obs-VM receives OTLP from every service, so apps do not need to know about each backend.',
      },
      'tail-sampling': {
        label: 'Tail-sampling processor',
        explain:
          'It waits for the whole trace, then keeps slow and error traces and drops most fast ones to save storage.',
      },
      tempo: {
        label: 'Tempo (traces)',
        explain:
          'Tempo stores the kept traces. Metrics go to Prometheus by remote-write and logs to Loki in the same way.',
      },
      grafana: {
        label: 'Grafana query',
        explain:
          'Grafana queries Tempo at read time and draws the trace. It stores no telemetry itself.',
      },
      'prom-scrape': {
        label: 'Prometheus scrape target',
        explain: 'The /metrics endpoint that Prometheus pulls from every interval.',
      },
      opensearch: { label: 'OpenSearch', explain: 'Search index for posts.' },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
    },
    distractors: [
      {
        hop: 'prom-scrape',
        feedback:
          'A scrape target is pull-based and serves only metrics. OTLP is push-based: the SDK sends spans to the Collector.',
      },
      {
        hop: 'opensearch',
        feedback:
          'OpenSearch here is the product search index. Traces are stored in Tempo, not in the search cluster.',
      },
      {
        hop: 'nat',
        feedback:
          'The Collector lives in the obs subnet inside the VPC. Traffic to it stays private and never needs the NAT gateway.',
      },
    ],
    wrongOrderFeedback: {
      'tail-sampling':
        'Tail sampling is a processor inside the Collector. The span must reach the Collector first.',
      tempo:
        'Spans pass through the sampling processor before export, so only kept traces reach Tempo.',
      grafana: 'Grafana can only show what a backend has already stored. Store the trace first.',
    },
    hints: {
      l1: 'Start inside the app process. Who creates the span?',
      l2: 'Apps push telemetry to one Collector. The Collector processes it, then exports each signal to its own store. Grafana only reads.',
      l3: {
        text: 'pulse-api OTel SDK → OTel Collector on Obs-VM → tail-sampling processor → Tempo → Grafana query.',
        command: 'docker ps',
        why: 'On the Obs-VM, docker ps lists the Collector, Tempo, Prometheus, Loki, and Grafana containers. Data flows from SDK to Collector to storage, and Grafana reads last.',
      },
    },
  },
  {
    id: 'tracer.s3-versioned-delete',
    title: 'Deleting a dump from a versioned bucket',
    request:
      'The backup-retention CronJob runs aws s3 rm on pg/daily-0001.dump in pulsegrid-backups because it is older than 7 days. Follow that dump until it is really gone.',
    variants: [
      {
        id: 'main',
        label: 'Delete path',
        path: [
          'retention-job',
          's3-api',
          'versioning',
          'noncurrent-version',
          'lifecycle',
          'expired',
        ],
      },
    ],
    hops: {
      'retention-job': {
        label: 'backup-retention CronJob',
        explain:
          'The job finds dumps older than 7 days and calls aws s3 rm on each one. It does not know the bucket is versioned.',
      },
      's3-api': {
        label: 'S3 API (DeleteObject via VPC gateway endpoint)',
        explain:
          'The DeleteObject call leaves the cluster through the S3 gateway endpoint, a private route inside the VPC.',
      },
      versioning: {
        label: 'Versioning: delete marker',
        explain:
          'Versioning is Enabled, so S3 does not remove any bytes. It adds a delete marker on top, and the old dump becomes a noncurrent version.',
      },
      'noncurrent-version': {
        label: 'Noncurrent version',
        explain:
          'The dump is hidden from a normal list but still stored and still billed. Every night adds one more, so the version count keeps growing.',
      },
      lifecycle: {
        label: 'Lifecycle rule',
        explain:
          'A rule with NoncurrentVersionExpiration (for example 30 days) tells S3 to remove noncurrent versions at that age. ExpiredObjectDeleteMarker cleans up the leftover marker.',
      },
      expired: {
        label: 'Version expired',
        explain:
          'S3 permanently deletes the noncurrent version. Only now does storage drop and the version count stop growing.',
      },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
      pvc: {
        label: 'PersistentVolumeClaim',
        explain: 'A request for a block volume mounted into a pod.',
      },
      'quota-monitor': {
        label: 'bucket-quota-monitor CronJob',
        explain: 'Lists every object version to report bucket size.',
      },
      restore: {
        label: 'Archive restore',
        explain: 'A request to bring an archived object back to a readable storage class.',
      },
    },
    distractors: [
      {
        hop: 'nat',
        feedback:
          'S3 calls from the cluster use the VPC gateway endpoint, a private route. They never need the NAT gateway.',
      },
      {
        hop: 'pvc',
        feedback:
          'The dump lives as an object in S3, not on a volume in the cluster. A PVC plays no part in deleting it.',
      },
      {
        hop: 'quota-monitor',
        feedback:
          'bucket-quota-monitor only reads the version list to report size. It deletes nothing, and it is the job that times out once versions pile up.',
      },
      {
        hop: 'restore',
        feedback:
          'A restore brings archived data back. Nothing here is archived: the old dump is a normal noncurrent version that is still stored.',
      },
    ],
    wrongOrderFeedback: {
      's3-api':
        'Something has to send the delete call first. Start with the job that runs aws s3 rm.',
      versioning:
        'Versioning decides what a delete means, but only once the DeleteObject call reaches S3.',
      'noncurrent-version':
        'The dump only becomes noncurrent after versioning puts a delete marker on top of it.',
      lifecycle:
        'The lifecycle rule acts on noncurrent versions. The dump must become noncurrent first.',
      expired:
        'Nothing is removed for real until the lifecycle rule reaches its age limit on the noncurrent version.',
    },
    hints: {
      l1: 'Ask what a delete means on a bucket where versioning is Enabled.',
      l2: 'With versioning, a delete adds a marker and keeps the old bytes as a noncurrent version. Only a lifecycle rule for noncurrent versions, or a delete of one specific version id, removes them.',
      l3: {
        text: 'backup-retention CronJob → S3 API via VPC gateway endpoint → delete marker → noncurrent version (still billed) → lifecycle rule (NoncurrentVersionExpiration) → version expired.',
        command: 'aws s3api list-object-versions --bucket pulsegrid-backups',
        why: 'The version list shows each old dump still present behind a delete marker. That is why storage keeps growing until a lifecycle rule expires them.',
      },
    },
  },
  {
    id: 'tracer.teleport-db-tunnel',
    title: 'psql through a Teleport DB tunnel',
    request:
      'An engineer wants to run psql against the pg-dev database from a laptop. Direct port 5432 is blocked by the security group.',
    variants: [
      {
        id: 'main',
        label: 'Tunnel path',
        path: [
          'tsh-login',
          'tsh-proxy-db',
          'psql',
          'teleport-proxy',
          'db-agent',
          'pgbouncer',
          'postgres',
        ],
      },
    ],
    hops: {
      'tsh-login': {
        label: 'tsh login (SSO)',
        explain:
          'tsh login --proxy=teleport.dev.pulsegrid.sim runs SSO and gives the laptop a short-lived certificate. No database password is stored anywhere.',
      },
      'tsh-proxy-db': {
        label: 'tsh proxy db (local listener)',
        explain:
          'tsh proxy db --tunnel --port 15432 pg-dev opens a listener on localhost:15432 that wraps every connection in TLS with the certificate.',
      },
      psql: {
        label: 'psql -h localhost -p 15432',
        explain:
          'psql connects to the local listener, not to the database. To psql it looks like a normal local Postgres.',
      },
      'teleport-proxy': {
        label: 'Teleport proxy (198.51.100.50)',
        explain:
          'The public Teleport proxy checks the certificate over TLS and forwards the session to the agent that serves pg-dev.',
      },
      'db-agent': {
        label: 'Teleport DB agent (bastion 10.50.0.30)',
        explain:
          'The agent on the bastion checks the role, records the session, and is the only host allowed to open connections into the data subnet.',
      },
      pgbouncer: {
        label: 'PgBouncer (10.50.5.10:6432)',
        explain:
          'PgBouncer accepts the connection from the agent and hands it a pooled server connection.',
      },
      postgres: {
        label: 'Postgres',
        explain: 'Postgres runs the query, and the rows travel back along the same chain.',
      },
      'direct-pg': {
        label: 'Direct to 10.50.5.20:5432',
        explain: 'A raw TCP connection from the laptop to the Postgres port.',
      },
      l4: {
        label: 'L4 load balancer',
        explain: 'Public entry point for user web and API traffic.',
      },
      nat: {
        label: 'NAT gateway',
        explain: 'Carries outbound traffic from private subnets to the internet.',
      },
      traefik: {
        label: 'Traefik ingress',
        explain: 'Routes HTTP requests by Host and path to cluster Services.',
      },
    },
    distractors: [
      {
        hop: 'direct-pg',
        feedback:
          'The security group blocks port 5432 from laptops. Postgres only accepts traffic that comes from the Teleport DB agent on the bastion.',
      },
      {
        hop: 'l4',
        feedback:
          'The L4 LB carries public user traffic to Traefik. Database sessions never use the public web entry point.',
      },
      {
        hop: 'nat',
        feedback:
          'The NAT gateway only carries connections that start inside private subnets. It cannot accept an inbound connection from a laptop.',
      },
      {
        hop: 'traefik',
        feedback:
          'Traefik routes HTTP by Host and path. A Postgres session is not HTTP, and the database is not behind the cluster ingress.',
      },
    ],
    wrongOrderFeedback: {
      'tsh-proxy-db':
        'The local tunnel needs a certificate to present. Run tsh login first to get one.',
      psql: 'Nothing listens on localhost:15432 until tsh proxy db opens the tunnel.',
      'teleport-proxy':
        'The proxy only sees a session once psql connects to the local listener and the tunnel forwards it.',
      'db-agent':
        'The agent is reached through the Teleport proxy. The laptop cannot reach the bastion directly.',
      pgbouncer:
        'PgBouncer only accepts connections from the DB agent on the bastion, so the agent comes first.',
      postgres:
        'Connections reach Postgres through the PgBouncer pool. Nobody connects to it directly.',
    },
    hints: {
      l1: 'psql is pointed at localhost. Ask what is listening there, and what it needed before it could start.',
      l2: 'Teleport swaps passwords and open ports for short-lived certificates. A local tunnel carries the session to the proxy, and an agent inside the network is the only thing the database trusts.',
      l3: {
        text: 'tsh login → tsh proxy db (localhost:15432) → psql → Teleport proxy (198.51.100.50) → DB agent on bastion (10.50.0.30) → PgBouncer (10.50.5.10:6432) → Postgres.',
        command: 'tsh proxy db --tunnel --port 15432 pg-dev',
        why: 'This opens the local listener that psql uses. Every hop after it only accepts traffic from the hop before it, so no database port is open to laptops.',
      },
    },
  },
  {
    id: 'tracer.prometheus-ingest',
    title: 'From span to Prometheus block',
    request:
      'A pulse-api request produces a span. Follow the latency metric made from it until Prometheus finally deletes it.',
    variants: [
      {
        id: 'main',
        label: 'Metric path',
        path: [
          'sdk',
          'otel-gateway',
          'spanmetrics',
          'gateway-scrape',
          'relabel',
          'tsdb-head',
          'blocks',
          'retention',
        ],
      },
    ],
    hops: {
      sdk: {
        label: 'pulse-api OTel SDK',
        explain: 'The SDK records the span and pushes it over OTLP to the gateway.',
      },
      'otel-gateway': {
        label: 'OTel gateway (tail sampling)',
        explain:
          'The gateway keeps all error traces and 10% of OK traces, then passes spans on inside its pipeline.',
      },
      spanmetrics: {
        label: 'spanmetrics connector',
        explain:
          'The connector turns spans into metrics such as traces_spanmetrics_duration_seconds_bucket. Each bucket and label combination is its own series.',
      },
      'gateway-scrape': {
        label: 'Prometheus scrapes the gateway (:8889)',
        explain:
          'The gateway exposes span metrics on its Prometheus exporter port, and Prometheus on obs-vm-01 scrapes them like any other target.',
      },
      relabel: {
        label: 'metric_relabel_configs (drop)',
        explain:
          'Drop rules in ops/obs-vm/prometheus.yml remove high-cardinality series before they are stored, so they never cost disk.',
      },
      'tsdb-head': {
        label: 'TSDB head (memory + WAL)',
        explain:
          'Kept samples land in the in-memory head block and the write-ahead log. Recent queries read from here.',
      },
      blocks: {
        label: 'Compacted blocks on disk',
        explain:
          'Every couple of hours the head is cut into a block on disk, and small blocks are compacted into bigger ones.',
      },
      retention: {
        label: 'Retention (size cap)',
        explain:
          'With 180d and 80GB caps, the cap hit first wins. Heavy histograms fill 80GB in about 25 days, so the oldest block is deleted then.',
      },
      loki: { label: 'Loki', explain: 'Stores log lines indexed by labels.' },
      grafana: { label: 'Grafana', explain: 'Draws dashboards by querying the stores.' },
      'tempo-metrics': {
        label: 'Tempo as metrics store',
        explain: 'Tempo used to hold metric samples.',
      },
      'remote-write': {
        label: 'Prometheus remote-write receiver',
        explain: 'An endpoint where senders push samples to Prometheus.',
      },
    },
    distractors: [
      {
        hop: 'loki',
        feedback: 'Loki stores logs. Span metrics are numeric time series and go to Prometheus.',
      },
      {
        hop: 'grafana',
        feedback:
          'Grafana only reads from the stores at query time. It is never in the write path and stores no samples.',
      },
      {
        hop: 'tempo-metrics',
        feedback:
          'Tempo stores the traces themselves. The metrics built from spans are sent to Prometheus, which is the metrics store.',
      },
      {
        hop: 'remote-write',
        feedback:
          'In PulseGrid the span metrics are scraped from the gateway, not pushed. That matters: metric_relabel_configs only run on scraped samples, so the drop rules would not touch remote-written data.',
      },
    ],
    wrongOrderFeedback: {
      'otel-gateway': 'The span starts in the app. The SDK has to export it to the gateway first.',
      spanmetrics:
        'The connector runs inside the gateway pipeline, so the span must reach the gateway first.',
      'gateway-scrape':
        'There is nothing to scrape until the spanmetrics connector builds a metric from the span.',
      relabel:
        'Drop rules run on each scrape result, so Prometheus has to scrape the gateway first.',
      'tsdb-head': 'Samples pass the drop rules before they are stored in the head block.',
      blocks: 'Blocks on disk are cut from the head block. Samples land in the head first.',
      retention: 'Retention deletes whole blocks on disk, so the data must be compacted first.',
    },
    hints: {
      l1: 'Spans and metrics are different signals. Find where a span is turned into a metric.',
      l2: 'The gateway builds metrics from spans and exposes them for Prometheus to scrape. Prometheus can drop series before storage, keeps the rest in a head block, cuts blocks to disk, and deletes the oldest block when a retention cap is reached.',
      l3: {
        text: 'OTel SDK → OTel gateway (tail sampling) → spanmetrics connector → Prometheus scrapes the gateway → metric_relabel_configs (drop) → TSDB head → compacted blocks → retention (size cap).',
        command: 'tsh ssh obs-vm-01 -- curl -s localhost:9090/api/v1/status/tsdb',
        why: 'The TSDB status lists the metrics with the most series. Those are the ones to drop before they reach the head, so the size cap stops cutting history short.',
      },
    },
  },
  {
    id: 'tracer.ansible-reconcile',
    title: 'Firewall change through Ansible reconcile',
    request:
      'Stage services need to send OTLP from 10.50.2.0/24 to port 4317 on obs-vm-01. An engineer makes the change the durable way.',
    variants: [
      {
        id: 'main',
        label: 'Reconcile path',
        path: [
          'commit',
          'git-push',
          'systemd-timer',
          'reconcile-pull',
          'ansible-playbook',
          'ufw-reload',
          'stage-otlp',
        ],
      },
    ],
    hops: {
      commit: {
        label: 'Commit ufw_rules',
        explain:
          'The engineer adds a rule for 10.50.2.0/24 to port 4317 under ufw_rules in ops/ansible/host_vars/obs-vm-01.yml. Git now holds the desired firewall.',
      },
      'git-push': {
        label: 'git push to pulsegrid/gitops',
        explain: 'The push makes the change visible to anything that pulls the repo.',
      },
      'systemd-timer': {
        label: 'ansible-reconcile timer',
        explain:
          'The systemd timer on obs-vm-01 fires every hour and starts /opt/ops/reconcile.sh.',
      },
      'reconcile-pull': {
        label: 'reconcile.sh pulls the repo',
        explain:
          'The script pulls pulsegrid/gitops, so the VM works from the same commit everyone else sees.',
      },
      'ansible-playbook': {
        label: 'ansible-playbook (UFW role)',
        explain:
          'Ansible reads host_vars/obs-vm-01.yml and renders the UFW role. Rules not in git are removed, and rules in git are added.',
      },
      'ufw-reload': {
        label: 'UFW reloaded on obs-vm-01',
        explain:
          'UFW reloads with the rendered rules, which now include port 4317 for the stage subnet.',
      },
      'stage-otlp': {
        label: 'Stage OTLP accepted',
        explain:
          'Senders in 10.50.2.0/24 can now reach port 4317, and the next reconcile keeps the rule because it is in git.',
      },
      argocd: {
        label: 'ArgoCD sync',
        explain: 'Syncs Kubernetes manifests from Git into the clusters.',
      },
      kubectl: {
        label: 'kubectl apply',
        explain: 'Sends manifests to a Kubernetes API server.',
      },
      'sg-console': {
        label: 'Cloud security group console',
        explain: 'A web console for editing cloud firewall rules by hand.',
      },
    },
    distractors: [
      {
        hop: 'argocd',
        feedback:
          'ArgoCD manages Kubernetes objects in the clusters. obs-vm-01 is a VM, and its config is applied by the Ansible reconcile timer.',
      },
      {
        hop: 'kubectl',
        feedback:
          'kubectl talks to a Kubernetes API server. UFW on a VM is not a Kubernetes object, so kubectl cannot change it.',
      },
      {
        hop: 'sg-console',
        feedback:
          'The blocked port is in UFW on the host, not in the cloud security group. A hand edit in a console is also not in git, so nobody can review or repeat it.',
      },
    ],
    wrongOrderFeedback: {
      'git-push': 'There is nothing to push yet. The rule has to be committed first.',
      'systemd-timer':
        'The timer can fire at any time, but it only applies what is in the repo. Push first.',
      'reconcile-pull': 'reconcile.sh only runs when the systemd timer starts it.',
      'ansible-playbook':
        'Ansible applies the files that reconcile.sh just pulled. The pull comes first.',
      'ufw-reload': 'UFW is reloaded by the playbook once it has rendered the new rules.',
      'stage-otlp': 'Stage traffic is still dropped until UFW reloads with the new rule.',
    },
    hints: {
      l1: 'Ask what owns the firewall on obs-vm-01 and how often it runs.',
      l2: 'The VM is reconciled from git every hour. Whatever is in host_vars wins, and anything else is reset. So the change has to start as a commit.',
      l3: {
        text: 'Commit ufw_rules → git push → ansible-reconcile timer → reconcile.sh pulls pulsegrid/gitops → ansible-playbook renders UFW → UFW reloaded → stage OTLP accepted.',
        command: 'tsh ssh obs-vm-01 -- systemctl status ansible-reconcile',
        why: 'The timer status shows the last and next runs. The next run applies whatever git says, which is why the rule must be in git.',
      },
    },
  },
  {
    id: 'tracer.secret-rotation',
    title: 'Rotating the notify-webhook token',
    request:
      'The push provider rotates the notify-webhook token. Follow the new token until notify-svc calls succeed again.',
    variants: [
      {
        id: 'main',
        label: 'Rotation path',
        path: [
          'provider-rotate',
          'kubectl-patch',
          'api-etcd',
          'pods-unchanged',
          'rollout-restart',
          'new-pods',
          'provider-accepts',
        ],
      },
    ],
    hops: {
      'provider-rotate': {
        label: 'Provider rotates token',
        explain:
          'The provider issues a new token and stops accepting the old one. notify-svc calls start failing with 401.',
      },
      'kubectl-patch': {
        label: 'kubectl patch secret notify-webhook',
        explain:
          'The engineer writes the new token into the Secret. The Secret is managed outside git, so this is the place to change it.',
      },
      'api-etcd': {
        label: 'API server stores Secret (etcd)',
        explain: 'The API server saves the new value in etcd. Any new reader gets the new token.',
      },
      'pods-unchanged': {
        label: 'Running pods unchanged',
        explain:
          'notify-svc reads the token as an environment variable when the container starts. Running pods keep the old value, so calls still fail.',
      },
      'rollout-restart': {
        label: 'kubectl rollout restart deploy/notify-svc',
        explain:
          'The restart replaces pods one by one, so the service stays up while every pod gets a fresh start.',
      },
      'new-pods': {
        label: 'New pods read new env',
        explain: 'Each new container starts with the env var built from the current Secret value.',
      },
      'provider-accepts': {
        label: 'Provider accepts calls',
        explain: 'notify-svc now sends the new token, and the provider accepts it.',
      },
      'argocd-sync': {
        label: 'ArgoCD sync',
        explain: 'Applies manifests from pulsegrid/gitops to the cluster.',
      },
      selfheal: {
        label: 'selfHeal revert',
        explain: 'ArgoCD rewrites drifted objects to match Git.',
      },
      'configmap-reload': {
        label: 'ConfigMap reload',
        explain: 'A sidecar that reloads an app when a mounted ConfigMap changes.',
      },
    },
    distractors: [
      {
        hop: 'argocd-sync',
        feedback:
          'The notify-webhook Secret is managed outside git. ArgoCD has nothing to sync for it, so a sync does not deliver the new token.',
      },
      {
        hop: 'selfheal',
        feedback:
          'selfHeal only reverts objects ArgoCD manages from Git. This Secret is not in git, so selfHeal neither reverts the patch nor applies it.',
      },
      {
        hop: 'configmap-reload',
        feedback:
          'The token is in a Secret, not a ConfigMap, and notify-svc reads it from an env var. No file reload can change an env var in a running process.',
      },
    ],
    wrongOrderFeedback: {
      'kubectl-patch': 'There is no new token to write until the provider rotates it.',
      'api-etcd': 'The API server only stores a new value after kubectl sends the patch.',
      'pods-unchanged':
        'The Secret has to change before you can see that running pods ignore it. Store the new value first.',
      'rollout-restart':
        'Restarting before the Secret is updated would start pods with the old token again.',
      'new-pods': 'New pods only appear after the rollout restart replaces the old ones.',
      'provider-accepts': 'Only pods started after the patch send the new token.',
    },
    hints: {
      l1: 'Ask when notify-svc reads the token: once at start, or on every call?',
      l2: 'Environment variables are copied into a process when it starts. Changing the Secret later does not touch processes that are already running, so they need a restart.',
      l3: {
        text: 'Provider rotates → kubectl patch secret → API server stores in etcd → running pods unchanged → kubectl rollout restart → new pods read new env → provider accepts.',
        command: 'kubectl --context=prod rollout restart deploy/notify-svc',
        why: 'The restart creates new containers, and new containers read the env var from the updated Secret.',
      },
    },
  },
];
