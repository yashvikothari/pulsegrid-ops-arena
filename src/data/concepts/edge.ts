import type { ConceptDef } from '../../types/content';

export const edgeConcepts: ConceptDef[] = [
  {
    id: 'edge.dns-proxied',
    pillar: 'edge',
    title: 'DNS-only vs Proxied records',
    mentalModel:
      'DNS turns a name into an IP address, and the client opens its connection to whatever address comes back. A DNS-only record answers with the origin itself, here the L4 load balancer at 198.51.100.20, so clients connect straight to it. A Proxied record answers with the CDN edge IPs 203.0.113.10 and 203.0.113.11 instead. Clients then talk to the edge, which can cache, run the WAF, and terminate TLS before it opens its own connection to the origin. The record type decides who sees the request first. Proxied hides the origin IP. DNS-only exposes it and skips every edge feature.',
    diagram: {
      steps: [
        { id: 'user', label: 'User', sub: 'browser' },
        { id: 'dns', label: 'DNS resolver', sub: 'pulsegrid.sim → 203.0.113.10' },
        { id: 'edge', label: 'CDN/WAF edge', sub: '203.0.113.10 / .11' },
        { id: 'lb', label: 'L4 LB', sub: '198.51.100.20' },
        { id: 'traefik', label: 'Traefik', sub: 'origin ingress' },
      ],
      links: ['lookup', 'connect to edge IP', 'edge fetches origin', 'TCP pass-through'],
      broken: {
        down: ['edge'],
        sub: {
          dns: 'pulsegrid.sim → 198.51.100.20',
          lb: 'hit directly by every client',
        },
        note: 'DNS-only answers with the LB IP, so clients skip the edge: no cache, no WAF, origin IP exposed.',
      },
    },
    breaks: {
      toggleLabel: 'Switch pulsegrid.sim to DNS-only',
      whatBreaks:
        'dig +short pulsegrid.sim now returns 198.51.100.20. Cache hit % falls to zero, origin RPS jumps, and WAF events stop because no request passes the edge.',
      mechanism:
        'The DNS answer decides where the first TCP connection goes. With DNS-only that answer is the origin LB, so every request bypasses the edge and the origin IP becomes public knowledge.',
    },
    check: {
      prompt:
        'You run `dig +short pulsegrid.sim` and get 198.51.100.20. A teammate says the WAF is blocking attack traffic as usual. What do you conclude?',
      options: [
        {
          id: 'a',
          text: 'The WAF is fine, because it also runs on the L4 load balancer.',
          explanation:
            'The WAF runs at the CDN edge. The L4 LB only forwards TCP and never reads HTTP, so it cannot apply WAF rules.',
        },
        {
          id: 'b',
          text: 'The record is DNS-only, so clients connect straight to the L4 LB and the WAF never sees their requests.',
          explanation:
            'Correct. 198.51.100.20 is the origin LB, not an edge IP. Clients connect to the address DNS returns, so traffic goes around the edge and its WAF.',
        },
        {
          id: 'c',
          text: 'The answer is a cached DNS value and does not change where traffic goes.',
          explanation:
            'Cached or fresh, the client still opens its connection to the IP it received. The answer is exactly what decides the path.',
        },
        {
          id: 'd',
          text: '198.51.100.20 is one of the CDN edge IPs, so the record is Proxied.',
          explanation:
            'The edge IPs are 203.0.113.10 and 203.0.113.11. A Proxied record would return one of those, never the LB address.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'Compare the dig answer with the list of CDN edge IPs.',
        l2: 'A Proxied record returns edge IPs. Whatever IP DNS returns is the server the client opens TCP to, so that server is the only one that sees the request first.',
        l3: {
          text: 'The answer is the L4 LB IP, so the record is DNS-only and traffic bypasses the WAF.',
          command: 'dig +short pulsegrid.sim',
          why: 'dig shows the exact address clients will connect to. An origin address means the edge, and every rule on it, is out of the path.',
        },
      },
    },
    links: { drills: ['cmd.dns-proxied', 'tracer.https-api'], missions: [] },
  },
  {
    id: 'edge.cdn-cache-key',
    pillar: 'edge',
    title: 'CDN cache, cache key, and Vary explosion',
    mentalModel:
      'A CDN keeps copies of responses close to users so the origin does less work. Each copy is stored under a cache key: normally host plus path, plus any query strings and headers you tell it to include. A request whose key matches a stored copy is a HIT and never leaves the edge. Every extra part of the key splits one object into many copies. `Vary: User-Agent` tells the edge to store a separate copy per browser string, and there are thousands of those. Add every query string to the key as well and the hit rate collapses, so almost every request travels to the origin.',
    diagram: {
      steps: [
        { id: 'user', label: 'User', sub: 'GET hero.jpg' },
        { id: 'edge', label: 'CDN edge', sub: 'key: host + path, 95% HIT' },
        { id: 'lb', label: 'L4 LB', sub: '198.51.100.20' },
        { id: 'traefik', label: 'Traefik', sub: 'route /imgproxy' },
        { id: 'imgproxy', label: 'img-proxy', sub: 'resize on MISS' },
        { id: 's3', label: 'S3', sub: 'pulsegrid-media-prod' },
      ],
      links: ['/imgproxy/w_640/hero.jpg', 'MISS only', 'TCP', 'Host + path', 'fetch original'],
      broken: {
        sub: {
          edge: 'key: path + all queries + User-Agent, 8% HIT',
          imgproxy: 'CPU saturated, 504s',
          s3: 'request rate and latency rising',
        },
        note: 'Every variant is its own cache object, so nearly every request is a MISS that reaches the origin.',
      },
    },
    breaks: {
      toggleLabel: 'Add Vary: User-Agent and all query strings to the cache key',
      whatBreaks:
        'Cache hit % drops sharply while origin RPS and p99 latency climb. img-proxy runs out of CPU and the edge starts returning 504s for images.',
      mechanism:
        'The edge returns a stored copy only when the full key matches. Thousands of User-Agent values and random query strings make each key nearly unique, so the cache keeps storing objects it never reuses.',
    },
    check: {
      prompt:
        'After a release, the CDN hit rate for /imgproxy drops from 95% to 8%. The image files did not change and request volume is the same. Which change best explains it?',
      options: [
        {
          id: 'a',
          text: 'S3 became slower to return originals.',
          explanation:
            'S3 speed affects how long a MISS takes, not whether a request is a HIT. The hit decision happens at the edge before S3 is involved.',
        },
        {
          id: 'b',
          text: 'Traefik was scaled down to one replica.',
          explanation:
            'Origin capacity changes latency and errors on MISS, but the edge decides HIT or MISS by key lookup alone.',
        },
        {
          id: 'c',
          text: 'img-proxy now sends `Vary: User-Agent` and the edge includes every query string in the key.',
          explanation:
            'Correct. Both changes multiply the number of distinct keys for the same image, so stored copies are almost never matched again.',
        },
        {
          id: 'd',
          text: 'The edge TLS certificate was renewed.',
          explanation:
            'A certificate secures the connection. It is not part of the cache key and does not change which stored copy matches.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Ask what has to be identical for two requests to share one cached copy.',
        l2: 'The edge looks up a key built from the URL and any headers listed in Vary. More distinct keys per file means fewer HITs, with the same traffic.',
        l3: {
          text: 'The cache key now includes User-Agent and all query strings, so the edge stores near-unique copies.',
          command: 'curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg',
          why: 'The response headers show the Vary header and the cache status. A Vary on User-Agent plus a MISS on a hot image confirms the key is too wide.',
        },
      },
    },
    links: {
      drills: ['tracer.cdn-image', 'tracer.imgproxy-rule', 'cmd.cdn-cache'],
      missions: ['m3-cdn-storm'],
    },
  },
  {
    id: 'edge.waf-modes',
    pillar: 'edge',
    title: 'WAF modes (Off, Log, Block) and false positives',
    mentalModel:
      'A WAF reads each HTTP request at the edge and compares it with rules that describe attacks, such as SQL injection patterns. Each rule has a mode. Off ignores matches. Log lets the request through but records the match, so you can see what the rule would catch. Block answers with a 403 at the edge, and the origin never sees the request. Rules are pattern matches, so some normal requests look like attacks. Those are false positives. Running a rule in Log first shows you its false positives before Block turns them into failures for real users.',
    diagram: {
      steps: [
        { id: 'user', label: 'User', sub: 'POST /api/v1/upload' },
        { id: 'waf', label: 'WAF rule', sub: 'mode: Log, match recorded' },
        { id: 'lb', label: 'L4 LB', sub: '198.51.100.20' },
        { id: 'traefik', label: 'Traefik', sub: 'route /api' },
        { id: 'api', label: 'pulse-api', sub: 'upload saved' },
      ],
      links: ['HTTPS', 'allowed, logged', 'TCP', 'Host + path'],
      broken: {
        cut: [1],
        sub: {
          waf: 'mode: Block, 403 at edge',
          api: 'never receives the upload',
        },
        note: 'Block stops matched requests at the edge, including the false positives you saw in Log.',
      },
    },
    breaks: {
      toggleLabel: 'Switch the rule from Log to Block',
      whatBreaks:
        'Normal requests that matched the rule now get a 403 from the edge, so users see failed uploads. Origin dashboards look quiet because those requests never arrive.',
      mechanism:
        'Block applies the same pattern match as Log but acts on it. Every false positive recorded in Log becomes a rejected real request.',
    },
    check: {
      prompt:
        'A WAF rule in Log mode records 2,000 matches per hour. Half of them come from the normal image upload in the mobile app. What should you do before switching it to Block?',
      options: [
        {
          id: 'a',
          text: 'Tune the rule or add an exception for the upload path, confirm in Log that the normal matches stop, then switch to Block.',
          explanation:
            'Correct. Log mode is the safe place to remove false positives. Block only after the matches you see are real attacks.',
        },
        {
          id: 'b',
          text: 'Switch to Block now, since half the matches are attacks.',
          explanation:
            'Block acts on every match. The 1,000 normal uploads per hour would fail with a 403, which is an outage you caused.',
        },
        {
          id: 'c',
          text: 'Turn the rule Off and let pulse-api validate input instead.',
          explanation:
            'This removes the false positives but also removes protection from the real attacks. Tuning keeps both goals.',
        },
        {
          id: 'd',
          text: 'Move the same rule to Traefik so the edge stays fast.',
          explanation:
            'The rule would match the same requests wherever it runs. Moving it does not fix false positives and loses edge filtering.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Look at which requests the rule matches in Log mode, not only how many.',
        l2: 'Log and Block use the same match. The only difference is the action, so whatever Log matches today, Block will reject tomorrow.',
        l3: {
          text: 'Exclude or tune the rule for the known-good upload path, verify in Log, then switch to Block.',
          why: 'Removing the false positives while still in Log means Block only rejects real attacks.',
        },
      },
    },
    links: { drills: ['blast.waf-block'], missions: ['m3-cdn-storm'] },
  },
  {
    id: 'edge.l4-vs-l7',
    pillar: 'edge',
    title: 'L4 TCP load balancer vs L7 Traefik ingress',
    mentalModel:
      'A load balancer spreads connections across backends. An L4 load balancer sees only IP addresses and TCP ports. It picks a backend and passes bytes through without reading them, which is fast and simple but cannot route by URL. Traefik works at L7: it terminates TLS, reads the HTTP Host header and path, and sends /api to pulse-api and /imgproxy to img-proxy. At PulseGrid the L4 LB at 198.51.100.20 forwards TCP 443 to the Traefik pods, and Traefik makes every routing decision. If Traefik runs short of replicas, the L4 LB has nowhere else to send traffic.',
    diagram: {
      steps: [
        { id: 'edge', label: 'CDN edge', sub: 'origin fetch' },
        { id: 'lb', label: 'L4 LB', sub: '198.51.100.20, TCP 443' },
        { id: 'traefik', label: 'Traefik ingress', sub: '3 replicas, Host + path rules' },
        { id: 'svc', label: 'pulse-api Service', sub: 'ClusterIP' },
        { id: 'pod', label: 'pulse-api Pod', sub: 'healthy' },
      ],
      links: ['TCP 443', 'bytes passed through', '/api → pulse-api', 'endpoints'],
      broken: {
        sub: {
          traefik: '1 replica at CPU limit, queueing',
          edge: '502 / 504 from origin',
        },
        note: 'The L4 LB keeps forwarding, but one Traefik pod queues every request, so 502 and 504 appear.',
      },
    },
    breaks: {
      toggleLabel: 'Scale Traefik to 1 replica',
      whatBreaks:
        'Origin p99 latency rises and 502 and 504 errors appear on every path, even though pulse-api and img-proxy pods are healthy.',
      mechanism:
        'All HTTP routing happens in Traefik. The L4 LB only sees TCP connections, so it cannot route around a saturated L7 layer.',
    },
    check: {
      prompt:
        'You want /api requests to reach pulse-api and /imgproxy requests to reach img-proxy. Both arrive on the same host and port 443. Where must that rule live?',
      options: [
        {
          id: 'a',
          text: 'On the L4 load balancer, as a port rule.',
          explanation:
            'Both paths use port 443. An L4 LB never reads the HTTP path, so it has nothing to tell them apart.',
        },
        {
          id: 'b',
          text: 'In DNS, with one record per path.',
          explanation: 'DNS resolves host names only. The path is never sent to DNS.',
        },
        {
          id: 'c',
          text: 'In the Security Group, allowing each path separately.',
          explanation:
            'Security Groups filter by IP, port, and protocol. They cannot see HTTP paths either.',
        },
        {
          id: 'd',
          text: 'In Traefik, because it terminates TLS and reads the HTTP path.',
          explanation:
            'Correct. Path routing needs the decrypted HTTP request, and Traefik is the first origin component that has it.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'Find the first component behind the edge that can read the URL.',
        l2: 'An L4 device sees addresses and ports. The path is inside the encrypted HTTP request, so only something that terminates TLS can read it.',
        l3: {
          text: 'Define the path routes in Traefik, which runs at L7.',
          why: 'Traefik decrypts the request and matches Host and path to pick the right Service.',
        },
      },
    },
    links: { drills: ['tracer.https-api'], missions: ['m3-cdn-storm'] },
  },
  {
    id: 'edge.tls-termination',
    pillar: 'edge',
    title: 'TLS termination points: edge, origin, pod',
    mentalModel:
      'TLS encrypts traffic between two points. Whoever terminates it holds a certificate and can read the HTTP inside. A request to pulsegrid.sim is decrypted more than once. The CDN edge terminates the user TLS so it can cache and run the WAF, then opens a new TLS connection to the origin. The L4 LB passes those bytes through untouched and holds no certificate. Traefik terminates again to read Host and path. It can also re-encrypt to the pod for end-to-end encryption. Each termination point needs a valid certificate, and each hop is a separate handshake that can fail on its own.',
    diagram: {
      steps: [
        { id: 'user', label: 'User', sub: 'valid padlock' },
        { id: 'edge', label: 'CDN edge', sub: 'TLS #1 terminated' },
        { id: 'lb', label: 'L4 LB', sub: 'pass-through, no cert' },
        { id: 'traefik', label: 'Traefik', sub: 'TLS #2 terminated' },
        { id: 'pod', label: 'pulse-api Pod', sub: 'plain HTTP or TLS #3' },
      ],
      links: ['HTTPS', 'new HTTPS to origin', 'encrypted bytes', 'in-cluster hop'],
      broken: {
        cut: [1],
        sub: {
          traefik: 'origin certificate expired',
          edge: 'origin handshake fails, error page',
        },
        note: 'The edge refuses the origin handshake, so users get an edge error even though pods are fine.',
      },
    },
    breaks: {
      toggleLabel: 'Let the Traefik origin certificate expire',
      whatBreaks:
        'Users still see a valid padlock but get an error page from the edge. Traefik and pulse-api logs show no requests at all.',
      mechanism:
        'The edge validates the origin certificate on its own TLS connection to Traefik. A failed handshake on that second hop stops the request, even though the user TLS to the edge is fine.',
    },
    check: {
      prompt:
        'Users load https://pulsegrid.sim with a valid padlock, yet every request returns an edge error page. Traefik access logs show no requests at all. Where is the TLS problem?',
      options: [
        {
          id: 'a',
          text: 'In the certificate the browser receives from the edge.',
          explanation:
            'The padlock is valid, so the first handshake between user and edge succeeded.',
        },
        {
          id: 'b',
          text: 'Between the edge and Traefik: the edge cannot complete the handshake with the origin certificate.',
          explanation:
            'Correct. The request reached the edge but never showed up in Traefik logs, so it failed on the second TLS hop.',
        },
        {
          id: 'c',
          text: 'In the L4 LB certificate.',
          explanation:
            'The L4 LB passes encrypted bytes through and holds no certificate, so it has nothing to expire.',
        },
        {
          id: 'd',
          text: 'Between Traefik and the pulse-api pod.',
          explanation:
            'If that hop failed, Traefik would have received and logged the requests. Empty Traefik logs place the failure before Traefik.',
        },
      ],
      correctId: 'b',
      hints: {
        l1: 'List every hop that does its own TLS handshake, then find the last one that clearly worked.',
        l2: 'Each termination point starts a fresh handshake. The padlock proves hop one. Empty Traefik logs prove nothing finished hop two.',
        l3: {
          text: 'Check and renew the origin certificate that Traefik presents to the edge.',
          command: 'curl -v https://pulsegrid.sim/api/v1/feed',
          why: 'The verbose output shows the edge handshake and the error the edge returns, which points at the origin hop rather than the user hop.',
        },
      },
    },
    links: { drills: ['tracer.https-api'], missions: [] },
  },
  {
    id: 'edge.vpc-subnets',
    pillar: 'edge',
    title: 'VPC subnets: public vs private in 10.50.0.0/21',
    mentalModel:
      'A VPC is your private network in the cloud, here 10.50.0.0/21. It is split into subnets, and each subnet has a route table that decides where packets go. A public subnet routes to the internet gateway, so anything in it with a public IP can be reached from outside. At PulseGrid that is only public-edge 10.50.0.0/24, where the L4 LB lives. Private subnets such as prod 10.50.3.0/24 and data 10.50.5.0/24 have no inbound path from the internet at all. They reach out only through the NAT gateway. A database in a private subnet cannot be scanned from the internet, whatever its firewall says.',
    diagram: {
      steps: [
        { id: 'internet', label: 'Internet', sub: 'clients and scanners' },
        { id: 'igw', label: 'Internet gateway', sub: 'public routes only' },
        { id: 'pub', label: 'public-edge subnet', sub: '10.50.0.0/24, L4 LB' },
        { id: 'prod', label: 'prod subnet', sub: '10.50.3.0/24, no public IPs' },
        { id: 'data', label: 'data subnet', sub: '10.50.5.0/24, Postgres 10.50.5.20' },
      ],
      links: ['inbound 443', 'to L4 LB', 'to Traefik nodes', 'PgBouncer 10.50.5.10:6432'],
      broken: {
        sub: {
          igw: 'now routes into the data subnet',
          data: 'Postgres has a public IP, reachable from internet',
        },
        note: 'The database is now one loose firewall rule away from the whole internet.',
      },
    },
    breaks: {
      toggleLabel: 'Route the data subnet to the internet gateway and give Postgres a public IP',
      whatBreaks:
        'Connection attempts from unknown public addresses start appearing in Postgres logs. One wrong Security Group rule would now expose the database directly.',
      mechanism:
        'Inbound reachability needs a route to the internet gateway plus a public IP. A private subnet has neither, so no inbound path exists no matter how firewall rules are set.',
    },
    check: {
      prompt:
        'Someone adds a Security Group rule that allows port 8080 from anywhere to the prod nodes in 10.50.3.0/24. Why can nobody on the internet reach them anyway?',
      options: [
        {
          id: 'a',
          text: 'Port 8080 is blocked by internet providers.',
          explanation:
            'Ports are not filtered globally. The block comes from the VPC routing, not from the port number.',
        },
        {
          id: 'b',
          text: 'A /21 network is too small to be routed on the internet.',
          explanation:
            'Size is not the issue. 10.50.0.0/21 is a private range and is never routed on the internet at any size.',
        },
        {
          id: 'c',
          text: 'The prod subnet has no route from the internet gateway and its nodes have no public IPs, so no packet can arrive.',
          explanation:
            'Correct. A firewall rule only filters packets that can arrive. Without a route and a public address, nothing arrives to filter.',
        },
        {
          id: 'd',
          text: 'The NAT gateway forwards inbound traffic only to approved pods.',
          explanation:
            'NAT only maps replies for connections that started inside. It never forwards new inbound connections to anyone.',
        },
      ],
      correctId: 'c',
      hints: {
        l1: 'Before asking whether a firewall allows a packet, ask whether the packet can get there at all.',
        l2: 'Reachability is routing first, filtering second. A subnet with no internet gateway route and no public IPs has no inbound path.',
        l3: {
          text: 'The routing makes prod private: no internet gateway route and no public IPs.',
          why: 'Routes decide whether a packet can reach the subnet. The Security Group rule is a mistake to fix, but it is not reachable from outside.',
        },
      },
    },
    links: { drills: ['blast.nat-detach', 'tracer.zero-trust-db'], missions: [] },
  },
  {
    id: 'edge.nat-egress',
    pillar: 'edge',
    title: 'NAT gateway egress IP vs VM public IP',
    mentalModel:
      'Pods in private subnets have no public IP, yet they still call out: webhooks, package mirrors, an external S3 endpoint. The NAT gateway sits in the public subnet and rewrites their source address to its own public IP, 198.51.100.30, then maps the replies back. So all stage and prod egress appears to come from 198.51.100.30, and that is the address partners allowlist. The dev VM is different. It has its own public IP, 198.51.100.31, and goes out directly. NAT only handles connections that start inside. It never accepts new inbound connections, so losing it breaks egress but not user traffic.',
    diagram: {
      steps: [
        { id: 'pod', label: 'notify-svc Pod', sub: 'src 10.50.3.41' },
        { id: 'route', label: 'Private route table', sub: 'default route → NAT' },
        { id: 'nat', label: 'NAT gateway', sub: 'src rewritten to 198.51.100.30' },
        { id: 'igw', label: 'Internet gateway', sub: 'public subnet' },
        { id: 'partner', label: 'Partner webhook', sub: 'allowlists 198.51.100.30' },
      ],
      links: ['outbound HTTPS', 'next hop', 'translated', 'out to internet'],
      broken: {
        down: ['nat'],
        cut: [1, 2],
        sub: { route: 'default route has no target' },
        note: 'Outbound calls from private pods time out. Inbound user traffic still works.',
      },
    },
    breaks: {
      toggleLabel: 'Detach the NAT gateway',
      whatBreaks:
        'notify-svc webhooks and calls to the external S3 endpoint time out, and egress errors climb. Users can still load the site because inbound requests do not use NAT.',
      mechanism:
        'The private route table sends internet-bound packets to the NAT gateway. With it detached the default route has no target, so packets are dropped before they leave the VPC.',
    },
    check: {
      prompt:
        'A partner says webhooks from PulseGrid prod are rejected by their allowlist. They allowlisted 198.51.100.31. What is wrong?',
      options: [
        {
          id: 'a',
          text: 'That is the dev VM public IP. Prod pods leave through the NAT gateway, so their source is 198.51.100.30.',
          explanation:
            'Correct. The NAT rewrites every prod source address to 198.51.100.30. The dev VM uses its own public IP, which prod never uses.',
        },
        {
          id: 'b',
          text: 'They should allowlist the prod pod addresses in 10.50.3.0/24.',
          explanation:
            'Private addresses are rewritten by NAT before leaving the VPC. The partner never sees them.',
        },
        {
          id: 'c',
          text: 'They should allowlist the CDN edge IPs 203.0.113.10 and 203.0.113.11.',
          explanation:
            'The edge IPs handle inbound user traffic. Outbound calls from pods do not pass through the CDN.',
        },
        {
          id: 'd',
          text: 'They should allowlist the L4 LB IP 198.51.100.20.',
          explanation:
            'The L4 LB accepts inbound connections. Pod egress does not leave through it.',
        },
      ],
      correctId: 'a',
      hints: {
        l1: 'Trace a webhook from a prod pod out to the partner. Which device is last to touch the source address?',
        l2: 'A private address cannot travel on the internet, so NAT replaces it with the NAT public IP. Only a host with its own public IP skips that step.',
        l3: {
          text: 'Ask the partner to allowlist 198.51.100.30, the NAT egress IP.',
          why: 'All prod and stage egress is translated to that address, so it is the only source the partner ever sees.',
        },
      },
    },
    links: { drills: ['blast.nat-detach'], missions: [] },
  },
  {
    id: 'edge.sg-vs-ufw',
    pillar: 'edge',
    title: 'Cloud Security Groups vs host UFW',
    mentalModel:
      'Two firewalls can guard the same VM. A cloud Security Group is enforced by the cloud network before a packet reaches the VM. It is stateful and managed through the cloud API, so a broken or compromised VM cannot change it. UFW runs inside the VM kernel and filters packets that have already arrived. A packet must pass both, outer layer first. If the Security Group blocks a port, UFW never sees the attempt. If the Security Group allows it but UFW denies it, the packet reaches the VM and is dropped there. When a connection times out, check both layers in order.',
    diagram: {
      steps: [
        { id: 'client', label: 'pulse-api OTel SDK', sub: 'prod subnet 10.50.3.0/24' },
        { id: 'sg', label: 'Security Group', sub: 'allow 4317 from 10.50.3.0/24' },
        { id: 'vm', label: 'Obs-VM', sub: 'obs subnet 10.50.6.0/24' },
        { id: 'ufw', label: 'UFW', sub: 'allow 4317' },
        { id: 'otel', label: 'OTel Collector', sub: 'receiving spans' },
      ],
      links: ['OTLP :4317', 'passes cloud filter', 'enters kernel', 'accepted'],
      broken: {
        cut: [3],
        sub: {
          ufw: 'default deny, no rule for 4317',
          otel: 'no data arriving',
        },
        note: 'The Security Group lets the packet in, then UFW drops it inside the VM.',
      },
    },
    breaks: {
      toggleLabel: 'Enable UFW with default deny on the Obs-VM',
      whatBreaks:
        'Traces and metrics from pulse-api stop arriving, and the OTel exporter logs connection timeouts. The Security Group looks correct, so the cloud console shows nothing wrong.',
      mechanism:
        'UFW filters inside the VM kernel after the Security Group has already allowed the packet. A default-deny policy with no allow rule for 4317 drops OTLP traffic at the last layer.',
    },
    check: {
      prompt:
        'OTLP from prod pods to the Obs-VM on port 4317 times out. The Security Group allows 4317 from 10.50.3.0/24. What is the most useful next check?',
      options: [
        {
          id: 'a',
          text: 'Widen the Security Group to allow 4317 from any source.',
          explanation:
            'The rule already allows the real source subnet. Widening it adds exposure and changes nothing for prod traffic.',
        },
        {
          id: 'b',
          text: 'Check the NAT gateway, since the traffic must leave the VPC.',
          explanation:
            'Prod and the Obs-VM are both inside 10.50.0.0/21. Traffic between them is routed locally and never uses NAT.',
        },
        {
          id: 'c',
          text: 'Switch pulsegrid.sim to Proxied so the edge can forward OTLP.',
          explanation:
            'The CDN handles inbound user HTTP. Internal OTLP between subnets never touches DNS records for the site.',
        },
        {
          id: 'd',
          text: 'Check UFW on the Obs-VM, since a packet allowed by the Security Group can still be dropped by the host firewall.',
          explanation:
            'Correct. The outer layer is ruled out, so the next layer in the path is the host firewall inside the VM.',
        },
      ],
      correctId: 'd',
      hints: {
        l1: 'List every filter between the pod and the collector, in the order a packet meets them.',
        l2: 'Security Groups filter before the VM. UFW filters inside it. If the first layer allows the packet, the second can still drop it.',
        l3: {
          text: 'Inspect the UFW rules on the Obs-VM and add an allow rule for 4317 from 10.50.3.0/24.',
          why: 'With the Security Group already correct, the host firewall is the only remaining filter that can drop the packet.',
        },
      },
    },
    links: {
      drills: [
        'tracer.otlp-pipeline',
        'cmd.reconcile-log',
        'tracer.ansible-reconcile',
        'blast.ufw-manual-edit',
      ],
      missions: ['m7-drift-audit'],
    },
  },
];
