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
];
