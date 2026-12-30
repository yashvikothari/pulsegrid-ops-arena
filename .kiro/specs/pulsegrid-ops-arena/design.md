# Design: PulseGrid Ops Arena

This design implements `requirements.md` within the rules in `.kiro/steering/project-rules.md`. Requirement references appear as **[R#.#]**.

## 1. Overview

PulseGrid Ops Arena is a static React SPA. Three layers sit inside the browser:

```
┌──────────────────────────────────────────────────────────────────┐
│ UI layer (React + Tailwind)                                      │
│  Lab · Drills · War-Room (Map + Workbench) · Chaos Sandbox       │
├──────────────────────────────────────────────────────────────────┤
│ State layer (Zustand)                                            │
│  simStore (World, metrics, loop)  progressStore  settingsStore   │
│  persist → localStorage          export/import JSON (zod)        │
├──────────────────────────────────────────────────────────────────┤
│ Pure simulation core (no React, fully unit-tested)               │
│  world/  actions/reducer  engine/tick  controllers/  metrics/    │
│  faults/  cli/ (tokenize → parse → handler → Action[] + output)  │
├──────────────────────────────────────────────────────────────────┤
│ Content (typed data modules)                                     │
│  data/concepts  data/drills  data/missions  data/faults  network │
└──────────────────────────────────────────────────────────────────┘
```

The key decision is that **all behavior is a pure function of `(World, Action | Tick) → World`**. The UI, the CLI, and the tests all use the same reducer and tick function. This gives deterministic tests, mission replay scripts **[R22.4]**, and one source of truth across surfaces **[R10.9]**.

## 2. Technology choices

| Concern | Choice | Reason |
|---|---|---|
| Build | Vite 5, TypeScript 5 (strict) | Required. Fast static output **[R1.1]** |
| UI | React 18, Tailwind CSS 3 | Required |
| Routing | `react-router-dom` v6 (`createBrowserRouter`) | Clean URLs. SPA rewrites handle deep links **[R1.6, R3.7]** |
| State | Zustand 4 with `persist` and `immer` middleware | Required. Immer keeps reducer code readable |
| Charts | Recharts 2 | Required **[R14]** |
| YAML | `yaml` (eemeli/yaml) | Parse errors include line numbers **[R15.4]** |
| Validation | `zod` | Import schema and data-shape checks **[R4.4]** |
| Icons | `lucide-react` (tree-shaken) | Small, consistent icon set |
| Tests | Vitest, `@testing-library/react`, jsdom | Required by steering |
| Lint | ESLint (typescript-eslint, react-hooks), Prettier | **[R22.5]** |

Alternatives I rejected:
- **xterm.js for the terminal**: realistic, but heavy (~250 KB), hard to style responsively, and awkward with React state. A custom React terminal is enough for line-based commands **[R12]**.
- **React Flow for the map**: adds weight and its own interaction model. A hand-authored SVG with two layouts (horizontal and vertical) is smaller and matches the steering rule **[R11]**.
- **Monaco or CodeMirror for `values.yaml`**: too heavy for small files. A textarea with a line-number gutter plus `yaml` parse errors covers the need. CodeMirror 6 can be added later if needed.

## 3. Directory structure

```
/
├─ .kiro/steering/project-rules.md
├─ .kiro/specs/pulsegrid-ops-arena/{requirements,design,tasks}.md
├─ public/_redirects
├─ vercel.json
├─ index.html
├─ src/
│  ├─ main.tsx
│  ├─ app/                 App shell, router, TopNav, BottomTabs, SettingsSheet
│  ├─ components/ui/       Button, Card, Tabs, Modal, Badge, Toggle, Quiz, HintLadder, Toast
│  ├─ features/
│  │  ├─ lab/              PillarGrid, ConceptCard, concept diagrams
│  │  ├─ drills/           tracer/, blast/, commands/
│  │  ├─ warroom/          MissionList, MissionScreen, Briefing, Objectives, Checkpoint, Postmortem
│  │  └─ chaos/            ChaosSandbox, FaultToggleCard
│  ├─ workbench/           Terminal, ArgoTree, GrafanaView, ConfigEditor, WorkbenchTabs
│  ├─ map/                 ArchitectureMap.tsx, layouts.ts, usePanZoom.ts, NodePopover.tsx
│  ├─ sim/
│  │  ├─ world/            types.ts, initialWorld.ts, selectors.ts
│  │  ├─ actions/          types.ts, reducer.ts
│  │  ├─ engine/           tick.ts, loop.ts, rng.ts, history.ts
│  │  ├─ controllers/      argocd.ts, rollouts.ts, kube.ts (scheduling, OOM, netpol)
│  │  ├─ metrics/          edge.ts, origin.ts, resources.ts, slo.ts, data.ts, obs.ts
│  │  └─ faults/           registry.ts (engine side, reads data/faults.ts)
│  ├─ cli/
│  │  ├─ tokenize.ts  parse.ts  normalize.ts  complete.ts  suggest.ts  registry.ts
│  │  └─ commands/         kubectl.ts rollouts.ts argocd.ts git.ts curl.ts dig.ts tsh.ts psql.ts aws.ts docker.ts builtins.ts
│  ├─ store/               simStore.ts progressStore.ts settingsStore.ts persistence.ts schema.ts
│  ├─ data/
│  │  ├─ network.ts        CIDRs, IPs, domains, service catalogue
│  │  ├─ concepts/         edge.ts k8s.ts gitops.ts data.ts obs.ts
│  │  ├─ drills/           tracer.ts blast.ts commands.ts
│  │  ├─ missions/         index.ts m1-selfheal-trap.ts m2-cni-split.ts m3-cdn-storm.ts
│  │  └─ faults.ts
│  └─ types/content.ts     HintSet, QuizQuestion, ConceptDef, MissionDef, FaultDef…
└─ tests/                  compliance.test.ts, missions.replay.test.ts (unit tests sit next to sources)
```

## 4. Routing and layout

| Route | Screen |
|---|---|
| `/` | Redirect to `/lab` (or last visited mode) |
| `/lab`, `/lab/:pillarId`, `/lab/:pillarId/:conceptId` | First-Principles Lab |
| `/drills`, `/drills/tracer/:id`, `/drills/blast/:id`, `/drills/commands/:id` | Fundamental Drills |
| `/missions`, `/missions/:missionId` | War-Room Missions |
| `/chaos` | Chaos Sandbox |
| `*` | Not-found page with links to the four modes |

`AppShell` renders `TopNav` at `md:` (≥ 768 px) and `BottomTabs` below **[R3.2, R3.3]**. The page body gets `pb-[calc(64px+env(safe-area-inset-bottom))]` on mobile so content is never hidden behind the tab bar. Settings open as a right sheet on desktop and a bottom sheet on mobile **[R3.8]**.

The mission and sandbox screens use `useMediaQuery('(min-width: 1024px)')`:
- **≥ 1024 px**: two equal columns. Map and objectives on the left, `WorkbenchTabs` on the right **[R16.2]**. A node click there also opens its tab.
- **< 1024 px**: one `Tabs` component (Objectives, Map, Terminal, ArgoCD, Grafana, Config). The active tab is kept in the URL (`?tab=terminal`). On this layout a node click shows its popover, and the popover's Open button switches tabs.
- The Chaos Sandbox uses the same `LiveLayout` without the Objectives tab.

Mission and drill routes are lazy-loaded with `React.lazy` to keep the initial bundle under budget **[R22.1]**.

## 5. Synthetic network plan [R2]

`src/data/network.ts` is the only place IPs and domains are defined. All other data imports from it.

| Segment | CIDR / IP | Hosts |
|---|---|---|
| VPC | `10.50.0.0/21` | Everything private |
| public-edge subnet | `10.50.0.0/24` | L4 LB private side, NAT GW, bastion |
| dev-k3s subnet | `10.50.1.0/24` | dev-k3s nodes, ArgoCD |
| stage subnet | `10.50.2.0/24` | stage nodes |
| prod subnets | `10.50.3.0/24`, `10.50.4.0/24` | prod nodes (2 AZs) |
| data subnet | `10.50.5.0/24` | PgBouncer, Stunnel, Postgres, Redis, ClickHouse, OpenSearch |
| obs subnet | `10.50.6.0/24` | Obs-VM |
| services | `10.50.7.0/24` | Kubernetes Service ClusterIPs (dev .10+, stage .40+, prod .70+), so every displayed IP stays in the VPC range |
| CDN edge anycast | `203.0.113.10`, `203.0.113.11` | What `dig` returns when Proxied |
| L4 LB public | `198.51.100.20` | What `dig` returns when DNS-only |
| NAT egress (prod/stage) | `198.51.100.30` | Outbound source IP |
| dev egress (k3s VM public IP) | `198.51.100.31` | Source IP of the dev crawler in Mission 3 |
| Obs-VM public | `198.51.100.40` | Shown in Security Group vs UFW concept |
| Teleport proxy | `198.51.100.50` | `tsh login` target `teleport.dev.pulsegrid.sim` |
| Pod CIDRs (cluster-internal, shown in `get pods -o wide`) | `10.50.1.128/25`, `10.50.2.128/25`, `10.50.4.128/25` | Carved from the VPC so every displayed IP stays in range |

The dev crawler in Mission 3 comes from `198.51.100.31` (the dev VM's own public IP), not the NAT egress. This also teaches "NAT egress IP vs VM public IP".

Hostnames: `pulsegrid.sim`, `api.pulsegrid.sim`, `img.pulsegrid.sim`, `stage.pulsegrid.sim`, `api.stage.pulsegrid.sim`, `argocd.dev.pulsegrid.sim`, `grafana.dev.pulsegrid.sim`, `teleport.dev.pulsegrid.sim`, `git.dev.pulsegrid.sim` (simulated GitOps repo `pulsegrid/gitops`). S3 buckets: `pulsegrid-media-prod`, `pulsegrid-media-stage`, `pulsegrid-backups`.

## 6. Domain model (`src/sim/world/types.ts`)

```ts
type EnvId = 'dev' | 'stage' | 'prod';
type Health = 'healthy' | 'degraded' | 'down';
type ServiceName = 'pulse-web' | 'pulse-api' | 'media-worker' | 'img-proxy' | 'realtime-hub'
  | 'auth-core' | 'notify-svc' | 'search-idx' | 'events-olap';

interface World {
  seed: number;
  tick: number;                       // monotonically increasing
  simTimeSec: number;                 // tick * 2 (active time only)
  clusters: Record<EnvId, Cluster>;
  edge: EdgeConfig;
  traefik: Record<EnvId, { replicas: number; readyReplicas: number; cpuLimitMillicores: number }>;
  git: GitRepo;
  argo: { apps: Record<string, ArgoApp> };         // key e.g. 'pulse-api-prod'
  data: DataLayer;
  obs: ObsVm;
  faults: Partial<Record<FaultId, FaultState>>;
  session: { tshLoggedIn: boolean; tshExpiresAtSec?: number; kubeContext: EnvId };
  metrics: MetricSnapshot;            // latest values (history kept outside World)
  events: SimEvent[];                 // capped at 200
  actionLog: ActionLogEntry[];        // every dispatched learner action, for anti-patterns
  mission?: MissionRuntime;           // objective streaks, hint usage, start tick
}

interface Cluster {
  env: EnvId; flavor: 'k3s' | 'managed'; cni: 'flannel' | 'cilium' | 'calico';
  enforcesNetworkPolicy: boolean;     // derived from cni: flannel=false
  nodes: Node[];                      // allocatable cpu/mem
  workloads: Record<ServiceName, Workload>;
  networkPolicies: NetworkPolicy[];
  pvcs: Pvc[]; pdbs: Pdb[];
}

interface Workload {
  kind: 'Deployment' | 'Rollout' | 'StatefulSet';
  image: string; tag: string; replicas: number;
  resources: { cpuReqM: number; cpuLimM: number; memReqMi: number; memLimMi: number };
  pods: Pod[];                        // derived each tick from replicas + controller state
  rollout?: RolloutState;             // Blue-Green: activeRs, previewRs, phase, autoPromotionEnabled
  baseLoad: { rps: number; memMiPerPod: number; cpuMPerRps: number; errorRate: number };
}

interface ArgoApp {
  name: string; env: EnvId; path: string;  // e.g. 'apps/pulse-api/prod/values.yaml'
  autoSync: boolean; selfHeal: boolean;
  sync: 'Synced' | 'OutOfSync' | 'Syncing';
  health: 'Healthy' | 'Progressing' | 'Degraded' | 'Suspended' | 'Missing';
  syncedRevision: string; pendingSyncUntilMs?: number;
}

interface GitRepo {
  commits: Commit[];                  // {sha, message, author, files: Record<path,string>}
  localHead: string; remoteHead: string;
  workingTree: Record<string, string>; // edited, uncommitted files
}

interface EdgeConfig {
  dnsMode: 'dns-only' | 'proxied';
  cacheKeyQuery: 'all' | 'allowlist' | 'ignore';
  varyHandling: 'honor-all' | 'normalize' | 'ignore-user-agent';
  imgproxyRule: { enabled: boolean; edgeTtlSec: number; normalizeKey: boolean };
  wafRules: WafRule[];                // {id, name, mode:'off'|'log'|'block', fpRate, pathExceptions[]}
  botManagement: boolean;
  s3Versioning: Record<string, 'Enabled' | 'Suspended' | 'Disabled'>;
  originTimeoutSec: number;           // 10
}
```

Desired state comes from git. `selectors.desiredFor(world, appName)` parses the `values.yaml` at `remoteHead` (memoized by sha) into a typed `AppValues` (`image.tag`, `replicaCount`, `resources`, `networkPolicy.ingress[]`, `traefik.replicas`). Live state is the `Cluster.workloads` entry. The ArgoCD controller compares a fixed list of fields.

`initialWorld(seed)` builds a healthy baseline: every service in every env, realistic resources, all apps Synced and Healthy, cache hit 92%, prod p99 180 ms, error budget 78% remaining.

## 7. Actions and reducer [R10.9]

```ts
type Action =
  | { type: 'kube/scale'; env; name; replicas }
  | { type: 'kube/setImage'; env; name; tag }
  | { type: 'kube/patchResources'; env; name; resources }
  | { type: 'kube/rolloutUndo'; env; name }
  | { type: 'kube/deleteNetworkPolicy'; env; name }
  | { type: 'rollouts/promote' | 'rollouts/abort' | 'rollouts/retry'; env; name }
  | { type: 'argo/setPolicy'; app; autoSync?; selfHeal? }
  | { type: 'argo/sync'; app } | { type: 'argo/syncComplete'; app }
  | { type: 'git/editFile'; path; content } | { type: 'git/commit'; message }
  | { type: 'git/revert'; sha } | { type: 'git/push' }
  | { type: 'edge/update'; patch: Partial<EdgeConfig> } | { type: 'edge/wafRule'; id; mode?; addException? }
  | { type: 'tsh/login' } | { type: 'tsh/logout' }
  | { type: 'db/vacuum'; table }
  | { type: 's3/rm'; bucket; key; recursive } | { type: 's3/deleteVersion'; bucket; key; versionId }
  | { type: 's3/setVersioning'; bucket; status }
  | { type: 'fault/set'; id; on: boolean };
  // Also: session/useContext, kube/deletePod, git/discard, git/pull, git/commitAndPush (Config editor),
  // tsh/dbLogin. Mission hint usage is recorded by the mission runtime (task group 14).
```

`reduce(world, action, meta: { source: 'cli' | 'ui' | 'sandbox' | 'system'; raw?: string })` returns `{ world, result }` (via immer). Successful actions are appended to `actionLog`. A failed action returns the original World and an error message. Imperative kube actions apply immediately, so the learner sees their change. Then the ArgoCD controller may revert it on the next tick (Section 8.2). This is the core of Mission 1.

## 8. Simulation engine [R10]

### 8.1 Loop (`engine/loop.ts`)

- `simStore.start()` creates **one** `setInterval(tickOnce, 2000)` and stores the handle. `stop()` clears it. Calling `start()` twice does nothing **[R10.1]**.
- A `visibilitychange` listener pauses the loop while the tab is hidden **[R10.6]**.
- `tickOnce` calls the pure `tick(world, rng)`, pushes the metric snapshot into `history` (ring buffer, 150 points per series, kept in the store but not persisted) **[R10.4]**, and sets state once, so React renders once per tick.
- ArgoCD's 3-second sync **[R13.5, R15.5]** does not line up with the 2 s tick. The reducer records `pendingSyncUntilMs`, and the store schedules `setTimeout(() => dispatch({type:'argo/syncComplete'}), 3000)`. While the loop is paused, the timer is cleared and re-armed with the remaining time on resume. Tests use Vitest fake timers.
- RNG: `mulberry32(seed)`. The RNG state is stored in the World so reloads and replays are deterministic **[R10.3]**.

### 8.2 Tick pipeline (`engine/tick.ts`) [R10.2]

```
tick(world):
  1. applyFaults        → apply continuous modifiers of active faults (e.g. bot RPS, S3 latency)
  2. controllers
       a. argocd        → for each app: compare desired(git) vs live
                           drift && autoSync && selfHeal → revert live, event "selfHeal reverted drift"
                           remoteHead != syncedRevision && autoSync → begin sync (3s)
       b. rollouts      → Blue-Green: create preview RS on tag change; Paused until promote
                           (if autoPromotionEnabled=false); promote switches activeRs
       c. kube          → reconcile pods to replicas; compute per-pod mem usage;
                           usage > limit → OOMKilled (restart, not ready 2 ticks);
                           node sum(usage) > allocatable → OOM-kill highest overcommit pod;
                           pending pods if sum(requests) > allocatable
  3. metrics            → edge → origin → resources → slo → data → obs (pure functions, below)
  4. history            → (in store) append snapshot
  5. mission            → evaluate objectives (streak counters), run anti-pattern detectors
  6. events             → refresh ArgoCD app health from this tick's pods and rollouts, cap lists
```

### 8.3 Metric models (`sim/metrics/*`)

The formulas are simple, explainable models, so the Lab can show the same math. Each output gets ±3% seeded noise.

**CDN cache hit ratio** **[R19, Fault 1]**
```
fQuery = { ignore: 1.0, allowlist: 0.97, all: 0.35 }[cacheKeyQuery]
fVary  = { 'ignore-user-agent': 1.0, normalize: 0.95, 'honor-all': 0.5 }[varyHandling]
hImg   = 0.92 × fQuery × fVary             // all + honor-all → 0.92×0.35×0.5 ≈ 0.16
botRps = crawlerActive && !botManagement ? 150 : 0
hBot   = keyNormalized ? hImg : 0          // the crawler's unique query strings only defeat an un-normalized key
hit    = (legitImg × hImg + botRps × hBot) / (legitImg + botRps)   // Mission 3 start ≈ 14%
```
The `/imgproxy` rule with `normalizeKey` forces `fQuery = 0.97` and `fVary = 1.0` for image traffic (≈ 89%). DNS-only mode bypasses the CDN and WAF entirely (hit = 0).

**WAF false positives**: for each Block rule, `blocked = rps × fpRate` on matching paths (unless excepted). Clients retry blocked requests with fresh signed URLs: `retryRps = blocked × 1.5`, which adds to edge RPS and reaches the origin as cache misses. Log mode only records would-be blocks.

**Origin and Traefik**
```
originRps = edgeRps × (1 − hit) + retryRps
capacity  = traefik.readyReplicas × 970 rps      // 1000m CPU limit, 1m per request/s
ρ         = originRps / capacity
traefikMs = 4 / (1 − min(ρ, 0.95)) + max(0, ρ − 0.95) × 3000   // queueing plus backlog when overloaded
s3Ms      = 150 + 2400 × min(1, (s3Rps / 1000)²)  // S3 slows down under heavy miss traffic
p99Ms     = (traefikMs + appMs) × (1 + 3·min(ρ,1)²) + (imgMissShare > 1% ? s3Ms + imgProxyMs : 0)
timeouts  = exp(−ln(100) × timeout / p99)         // exponential tail: P(latency > 10 s)
```
S3 latency is a symptom: it falls back to about 190 ms once the cache key is fixed, which is the lesson of Mission 3. With the storm conditions, the model gives about 14% hit, p99 near 15 s, and about 4% edge 504s. Fixing only the cache leaves one Traefik replica overloaded (p99 about 2 s), and only scaling Traefik leaves S3 slow (p99 about 2.5 s), so both fixes are needed.

```
```

**Resources**: `cpuUsageM = baseCpu + rps × cpuMPerRps`. `throttlePct = max(0, (cpuUsageM − cpuLimM) / cpuUsageM)`, and throttling adds latency. Memory per pod follows `memMiPerPod × loadFactor` plus a slow sawtooth (GC). Above `memLimMi` the pod is OOMKilled.

**NetworkPolicy reachability** (`kube.canReach(cluster, from, to, port)`): if `!enforcesNetworkPolicy`, return true. Otherwise, if any policy selects `to` with `policyTypes: Ingress`, require a matching ingress rule (podSelector or namespaceSelector plus port). Unreachable dependencies turn into errors for the caller (`pulse-api` login 5xx on stage).

**SLO and burn rate** **[R14.4]**
```
errorRate      = (5xx + 504 + wafFalseBlocks) / totalRps
burnRate       = errorRate / (1 − sloTarget)            // sloTarget = 0.999
budgetConsumed += errorRate × tickSimSeconds / (windowSeconds × (1 − sloTarget))
```
Each 2 s tick counts as 120 simulated seconds (`timeScale = 60`) against a 30-day window. That way a 10-minute incident visibly burns budget. The fast-burn line sits at 14.4×.

**Data and Obs**: Postgres dead tuples grow 1% of live rows per tick when autovacuum is off (autovacuum runs when a table passes 5%). Per-query latency is `4 ms × (1 + 30 × deadRatio²)`, and pulse-api runs about 6 queries per request. Prometheus `series` grows 8% per tick under the cardinality fault. `effectiveRetentionDays = min(timeCap, sizeCapBytes / (series × bytesPerSeriesPerDay))`.

### 8.4 Health derivation (map colors) [R11.2]

`selectors.nodeHealth(world): Record<MapNodeId, { health; reason; metrics: KV[] }>`, with fixed thresholds. For example, CDN is degraded when hit < 60% and down when 504 > 5%. Traefik is degraded when ρ > 0.8. A cluster is degraded when any pod is not ready. The reason string feeds the node popover.

## 9. Fault model [R21]

```ts
interface FaultDef {
  id: FaultId; label: string; pillar: PillarId;
  mechanism: string;                         // 1–2 sentence first-principles explanation
  affects: { nodes: MapNodeId[]; metrics: MetricKey[] };
  inject(w: World): void;                    // immer draft: set config into the bad state
  revert(w: World): void;                    // restore baseline values for those fields
  modifiers?(w: World): void;                // optional per-tick effect (e.g. bot RPS, series growth)
}
```

Six faults are defined in `data/faults.ts` (requirements Appendix G). `inject` and `revert` only touch the fields they own, so faults stack **[R21.3]**. Missions reuse the same faults in their setup and add mission-only conditions (for example a specific bad commit) through `setup()`. The learner fixes a mission by changing config (git, edge, kube). They never toggle a fault off. The Sandbox toggles call `fault/set`.

## 10. CLI design [R12]

Pipeline for one input line (`cli/execute.ts`, pure):

```
raw → tokenize (quotes, escapes, `--`) → parseArgs (--k=v, --k v, -k v, -sI)
    → family handler(ctx) → { lines, actions, after? }
    → reduce(world, action, {source:'cli', raw}) for each action → { world, lines }
```
The terminal (task group 11) stores the returned World in `simStore`.

- **Registry**: a tree of `CommandSpec { name, summary, usage, args, flags, children?, handler?, complete? }`. Handlers are pure: `(parsed, world) => CliResult`. They read the World and return actions. They never mutate.
- **Context**: `--context=dev|stage|prod` (or `--context dev`) overrides `world.session.kubeContext`. `kubectl config use-context` changes the default. The prompt shows `ops@pulsegrid (prod) $`.
- **Output**: `Line = { text: string; tone?: 'muted'|'ok'|'warn'|'err' }`. Table output uses a `formatTable()` helper that matches kubectl column layout.
- **Completion** (`complete.ts`) **[R12.3]**: walks the registry with the tokens so far. Dynamic completers pull names from the World (pods for the current context, ArgoCD app names, rollout names, git SHAs, buckets). One match completes inline. Several matches print a list and complete the common prefix.
- **Suggestions** (`suggest.ts`) **[R12.4]**: Damerau-Levenshtein over sibling command names, distance ≤ 2.
- **Normalization** (`normalize.ts`) **[R9.3]**: turns parsed input into a canonical string (sorted flags, `--k=v` form, context resolved). Guided Command drills compare normalized forms.
- **Gating** **[R12.8]**: `psql` checks `session.tshLoggedIn` and expiry (certs last 12 simulated hours). Otherwise it prints `ERROR: no valid Teleport certificate. Run 'tsh login --proxy=teleport.dev.pulsegrid.sim' …` and explains why short-lived certs replace shared passwords.
- **`kubectl exec <pod> -- curl <url>`**: uses `kube.canReach`. This is how Mission 2 shows dev succeeding and stage timing out (`curl: (28) Connection timed out after 5000 ms`).
- **`git`**: `revert <sha>` builds the inverse patch of that commit's files on the working tree and commits locally. `push` moves `remoteHead`, and ArgoCD sees the change on the next tick.
- **Terminal UI**: a scrollback `<div role="log" aria-live="polite">` plus an `<input>`. It handles Up/Down history (persisted, last 100), Tab, Ctrl+L, and Ctrl+C. On mobile, a row of chips above the keyboard offers Tab, ↑, ↓, and Ctrl+C. The cheat-sheet is a collapsible side panel (desktop) or sheet (mobile), shown only in Practice Mode **[R12.6, R12.7]**.

## 11. Content schemas (`src/types/content.ts`)

```ts
interface HintSet { l1: string; l2: string; l3: { text: string; command?: string; why: string } }

interface QuizQuestion {
  prompt: string;
  options: { id: string; text: string; explanation: string }[];
  correctId: string;
  hints: HintSet;
}

interface ConceptDef {
  id: string; pillar: PillarId; title: string;
  mentalModel: string;                 // plain English, ≤ 120 words
  diagram: DiagramId;                  // key into a map of small SVG components
  breaks: { toggleLabel: string; whatBreaks: string; mechanism: string };
  check: QuizQuestion;
  links: { drills: string[]; missions: string[] };
}

interface TracerScenario {
  id: string; title: string; request: string;
  variants: { id: string; label: string; path: HopId[] }[];      // 1 or 2 variants
  hops: Record<HopId, { label: string; explain: string }>;
  distractors: { hop: HopId; feedback: string }[];
  wrongOrderFeedback: Partial<Record<HopId, string>>;            // correct hop, wrong position
  hints: HintSet;
}

interface BlastScenario { id; title; setup; action; question: QuizQuestion;
  affected: MapNodeId[]; saferAlternative: string }

interface CommandDrill { id; goal; context?: EnvId; chips: string[]; accepted: string[];
  wrong: Record<string, string>; readOutput: string; worldSetup?: FaultId[]; hints: HintSet }

interface MissionDef {
  id: string; number: 1 | 2 | 3; title: string; pillars: PillarId[];
  briefing: { situation: string; impact: string; pages: string[] };
  parMttrSec: number;
  faults: FaultId[];
  setup(w: World): void;                              // immer draft
  objectives: { id: string; label: string; check(w: World): boolean; hints: HintSet }[];
  antiPatterns: { id: string; label: string; why: string;
                  detect(log: ActionLogEntry[], w: World): boolean }[];
  checkpoint: QuizQuestion;
  postmortem: { rootCause: string; contributing: string[]; lessons: string[];
                creditActions?: { match(a: ActionLogEntry): boolean; label: string }[] };
  solutionScript: string[];                           // CLI lines + 'ui:' actions, used by replay test
}
```

Missions are TypeScript and not JSON, because `check` and `detect` are functions. They stay data-like: small predicates over World selectors. The engine has no mission-specific branches **[R16.1]**.

## 12. Missions

Each objective must pass for 3 consecutive ticks **[R16.5]**. The runtime stores `streak[objectiveId]`.

### Mission 1: GitOps selfHeal rollback trap + stuck Blue-Green (par 6:00)

- **Setup**: the git log shows commit `a1f9c2e ci: bump pulse-api prod to v2.4.1`. Prod `pulse-api` is a Rollout (Blue-Green, `autoPromotionEnabled: false`) running v2.4.1 with `errorRate = 0.08`. The app `pulse-api-prod` has autoSync and selfHeal on.
- **Trap**: `kubectl set image` or `rollout undo` applies, the next tick reverts it, and the terminal plus ArgoCD show `selfHeal: reverted drift (image.tag v2.4.0 → v2.4.1)`.
- **Intended path**: `argocd app history` / `git log` → `git revert a1f9c2e` → `git push` → ArgoCD syncs (3 s) → a preview RS for v2.4.0 comes up, and the Rollout reports `Paused - BlueGreenPause` → `kubectl argo rollouts get rollout pulse-api --context=prod` → `promote`.
- **Objectives**: live tag == git tag == v2.4.0; Rollout Healthy with active == v2.4.0 RS; prod 5xx < 0.5%.
- **Anti-patterns**: more than one imperative rollback attempt; turning off selfHeal or autoSync on a prod app; `rollouts abort` after the revert (leaves v2.4.1 active).
- **Checkpoint**: "Why did your `kubectl rollout undo` disappear within seconds?" Correct answer: ArgoCD treats git as desired state and selfHeal reconciles live drift back to it.

### Mission 2: Flannel vs Calico NetworkPolicy split + stage memory overcommit (par 8:00)

- **Setup**: commit `7be41d0 feat(auth-core): default-deny ingress` exists in `apps/auth-core/{dev,stage}/values.yaml` with `networkPolicy.ingress: []`. dev-k3s uses Flannel (`enforcesNetworkPolicy=false`). Stage uses Calico (prod uses Cilium). Stage `media-worker`: 4 replicas, request 256Mi, limit 2Gi, steady usage about 1.4Gi. Stage has 2 nodes with 4Gi allocatable each, so pods OOM under load spikes. Fault `stage-mem-overcommit` is active.
- **Signals**: stage login 503s; `kubectl --context=stage exec deploy/pulse-api -- curl -m5 http://auth-core:8443/healthz` times out, while the same in dev returns `200 OK`; `describe pod` shows OOMKilled with exit code 137; `describe node` shows memory limits above 100% of allocatable (for example `5632Mi (137%)`).
- **Intended fix**: add an ingress rule to stage `auth-core` values (`from: podSelector app=pulse-api, port 8443`) and commit. Set `media-worker` requests to about 1536Mi and limits to about 1792Mi, and reduce replicas to fit, or keep 4 replicas with right-sized requests that trigger Pending (the learner then sees why requests matter). Commit through `values.yaml`.
- **Objectives**: reachability true *and* a default-deny policy on auth-core still exists; zero OOMKills for 3 ticks; sum of stage memory requests ≤ allocatable.
- **Anti-patterns**: deleting the NetworkPolicy; raising limits without raising requests; `kubectl patch` in stage while selfHeal is on (counts once, then the revert itself teaches).
- **Checkpoint**: "Why did the policy pass testing in dev?" Correct answer: Flannel does not implement NetworkPolicy, so the API accepted the object but nothing enforced it.

### Mission 3: CDN 504 image storm (par 10:00)

- **Setup**: faults `cache-key-explosion`, `traefik-single-replica`, plus mission conditions: S3 fetch p99 2500 ms, WAF rule `sqli-generic-942` in Block mode with `fpRate 0.06` on `/imgproxy/*` (signed URLs contain `sig=...` that looks like an injection pattern), and the dev crawler active from `198.51.100.31`.
- **Signals**: Grafana shows 14% cache hit, p99 above 9 s, and 504 spikes; `curl -I https://pulsegrid.sim/imgproxy/w_640/hero.jpg?sig=FAKE…` returns `x-cache: MISS`, `vary: Accept-Encoding, User-Agent`, `age: 0`; WAF events in the Config tab show blocks on legitimate paths; `docker logs` on Obs-VM Loki shows `user_agent="pulse-crawler-dev"`.
- **Intended path**: enable the `/imgproxy` rule with key normalization (or set query allow-list and ignore User-Agent in Vary) → hit rate climbs to about 89%. Set `traefik.replicas: 3` in prod values and commit. Set WAF rule to Log or add a `/imgproxy/*` exception. Optionally enable Bot management.
- **Objectives**: hit ≥ 85%; 504 < 1%; p99 < 800 ms; Traefik ready ≥ 2; no WAF false-positive blocks on `/imgproxy`.
- **Anti-patterns**: scaling `img-proxy` before cache hit ≥ 60% (treating a symptom); setting all WAF rules to Off; `kubectl scale` Traefik imperatively (reverted by selfHeal).
- **Checkpoint**: "Which single change removed most of the load and why?" Correct answer: cache key normalization, because origin RPS scales with (1 − hit ratio).
- **Credit**: Bot management on shows as a contributing-factor fix in the postmortem **[R19.6]**.

## 13. Scoring and postmortem [R20]

```ts
function rank(r: { mttrSec; parSec; antiPatterns: number; checkpointCorrect: boolean; l3Used: number }): 'S'|'A'|'B' {
  if (r.mttrSec <= r.parSec && r.antiPatterns === 0 && r.checkpointCorrect && r.l3Used === 0) return 'S';
  if (r.mttrSec <= 2 * r.parSec && r.antiPatterns <= 1 && r.checkpointCorrect) return 'A';
  return 'B';
}
```

MTTR is `(tickAtAllMet − mission.startTick) × 2` seconds. It counts only active ticks, so a paused or hidden tab does not count. The postmortem shows **Anti-patterns avoided** as the mission's catalogue minus those committed. The timeline is built from `actionLog` entries tagged as significant (git push, sync, promote, edge changes, scale). "Copy as Markdown" uses `navigator.clipboard.writeText` and falls back to a selectable `<textarea>` **[R20.5]**.

## 14. Stores and persistence [R4]

| Store | Persisted | Contents |
|---|---|---|
| `settingsStore` | yes | `mode: 'practice' \| 'hardcore'`, `reducedMotion`, `lastRoute` |
| `progressStore` | yes | concept results, drill results, hint usage per item, mission bests `{rank, mttrSec, completedAt}`, terminal history |
| `simStore` | partially | `world` (without `metrics` history), `scope: 'mission' \| 'sandbox'`, `missionId`; `history` and the interval handle are memory-only |

- Each store uses `persist` with its own key (`pg-settings`, `pg-progress`, `pg-sim`), `version: 1`, and a `migrate` function.
- **Export** builds `{ schemaVersion: 1, exportedAt, settings, progress, sim }` and downloads `pulsegrid-ops-arena-YYYYMMDD.json` through a Blob URL.
- **Import** reads the file with `FileReader`, `JSON.parse`, then validates with `ExportSchema` (zod). If validation passes, it replaces all three stores. If it fails, it shows the first zod issue path and message and changes nothing **[R4.5]**. The size limit is 2 MB.
- **Storage failure**: a custom `storage` wrapper catches `QuotaExceededError` and `SecurityError`, switches to an in-memory map, and raises a toast once **[R4.7]**.

## 15. UI components

- **HintLadder** **[R5]**: three stacked buttons. Each is disabled until the previous tier is revealed. In Hardcore Mode the L3 button is disabled with the note "Hardcore Mode: exact steps are off. Use your diagnostics." **[R5.6]**. Revealing dispatches `hint/reveal` (mission) or updates `progressStore` (lab and drills). The L3 command renders as a chip with "Paste to terminal", using a `terminalBus.paste()` event in the simStore.
- **ConceptCard** **[R6]**: header, mental model, `<Diagram broken={toggle} />`, "What breaks" `Toggle`, `Quiz`, `HintLadder`, links. Diagrams are small SVG components (one per `DiagramId`) that accept a `broken` boolean.
- **Tracer** **[R7]**: hop board as a responsive grid of buttons (2 columns on mobile, 4 on desktop). The traced path renders above as a horizontal list on desktop and a vertical list on mobile. The packet animation is a CSS transform, skipped when reduced motion is on.
- **ArchitectureMap** **[R11]**: `layouts.ts` exports `horizontal` and `vertical` coordinate maps for the same node and edge IDs. Nodes are `<g role="button" tabIndex={0} aria-label="Traefik, degraded: CPU at limit">` with a health ring plus an icon (✓ / ! / ✕), so color is not the only signal **[R22.6]**. Edge flow uses an animated `stroke-dashoffset` whose speed scales with RPS. `usePanZoom` handles pointer events (drag, pinch, wheel) through a `transform` on an inner `<g>`, with a "Fit" button.
- **GrafanaView** **[R14]**: six `ResponsiveContainer` + `LineChart`/`AreaChart` panels with `isAnimationActive={false}` and `dot={false}`. The chart data is a memoized slice of the ring buffer (30 or 150 points). Panels stack in one column on mobile and two on desktop.
- **ArgoTree** **[R13]**: env filter, app cards with sync and health badges, an expandable tree (nested `<ul role="tree">`), toggles, Sync, and a Diff modal (two columns, changed fields highlighted).
- **ConfigEditor** **[R15]**: an Edge section (toggles and selects, WAF rule table with mode select and an "Add exception" field, WAF event feed) and a GitOps section (app/env picker, textarea with gutter, live YAML validation, diff preview, commit message input, Commit & Push).

## 16. Performance

- One store update per tick. Components subscribe with narrow selectors and `shallow` equality.
- History is a fixed-size typed ring buffer that is converted to chart arrays only for visible panels.
- The map re-renders only health and flow attributes. Static geometry is memoized.
- Route-level code splitting keeps Recharts out of the Lab bundle.
- Target: tick plus render under 16 ms at 4× CPU throttle in Chrome DevTools **[R22.2]**.

## 17. Testing strategy [R22]

| Area | Tests |
|---|---|
| CLI | Tokenizer (quotes, `--`), parser (flag forms), normalize equivalence, completion, suggestions, one golden-output test per command family |
| Engine | Tick order (spy on stages), determinism (same seed and actions give the same World), ring buffer |
| Controllers | selfHeal reverts drift; autoSync off leaves drift; Blue-Green pause and promote; OOMKill when usage > limit; node overcommit; NetworkPolicy enforcement by CNI |
| Metrics | Cache hit math (14% and 89% cases), queueing latency monotonic in ρ, 504 threshold, burn-rate formula, retention min(time, size) |
| Scoring | Rank boundaries for S, A, and B |
| Persistence | Export → import round trip; invalid file rejected with no state change; storage-failure fallback |
| Compliance | Scan `src/data/**` and `src/sim/world/initialWorld.ts` for IPv4 outside allowed ranges, non-allowed domains, secret-shaped strings without `FAKE` **[R2.5]** |
| Missions | Replay `solutionScript` through the reducer and tick in headless mode, then assert all objectives met, zero anti-patterns, and rank S reachable **[R22.4]**. Replay a trap script and assert the anti-pattern is detected |
| UI smoke | Render each route; mobile vs desktop nav switching; HintLadder ordering |

## 18. Deployment

- `vercel.json`: `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`.
- `public/_redirects`: `/*    /index.html   200`.
- `npm run build` → `tsc -b && vite build`. Output: `dist/`. Vercel and Netlify detect Vite automatically, so neither needs configuration beyond these files.
- README sections: what it is, local dev, deploy buttons and instructions, content authoring guide (how to add a concept, drill, mission, or fault).

## 19. Risks and open questions

1. **Content volume**: 27 concepts, 5 tracers, 10 blast scenarios, 8 command drills, and 3 missions add up to a lot of hand-written text and hints. Mitigation: typed schemas plus a content test that fails on missing hint tiers or explanations.
2. **CLI realism vs scope**: the CLI supports a defined subset (Appendix F). Unsupported but real commands print a "not simulated in PulseGrid" message with the closest supported alternative, so they do not fail silently.
3. **Hardcore Mode scope** (decided): Hardcore hides the cheat-sheet and command chips and disables L3 hints everywhere, so learners rely on diagnostics. Tab completion and L1/L2 hints stay available.
4. **Mission 2 fix path**: right-sizing `media-worker` can lead to Pending pods if the learner keeps 4 replicas. I treat that as a teaching moment, not a failure. Objective (c) checks requests ≤ allocatable, so the learner must reduce replicas or requests consistently.

## 20. Implementation notes (task groups 11–14)

- **Mission runtime** lives in `World.mission` (status, start tick, objective streaks, hint tiers, anti-pattern ticks, checkpoint answer), so it is persisted and replayable. Mission logic stays in `src/data/missions/` and is looked up through a registry; the engine's `mission` stage evaluates any registered mission generically.
- **Mission actions**: `mission/begin`, `mission/revealHint`, `mission/answerCheckpoint` (only the first answer counts), `mission/abandon`.
- **Starting a mission** builds a fresh World, injects the mission's faults, runs its `setup`, and simulates 5 warm-up ticks so the incident is visible at the briefing. The learner log starts empty.
- **Push → sync**: a push that changes an app's file starts that app's 3 s sync immediately when auto-sync is on, or marks it OutOfSync when it is off (R15.5).
- **Terminal scrollback** is kept in a UI store, so switching tabs does not lose output. Command history is persisted in progress.
- **Map layout** is chosen by container width (vertical under 560 px). Wheel zoom needs Ctrl/Cmd or a trackpad pinch, so page scrolling still works.
- **Grafana** is lazy-loaded with Recharts, keeping it out of the initial bundle.

## 21. Implementation notes (task groups 15–18)

- **CNI**: stage runs Calico and prod runs Cilium (changed from the original plan at the user's request). Both enforce NetworkPolicy, so Mission 2 is "Flannel vs Calico".
- **Concept diagrams** use one data-driven `DiagramSpec` (ordered steps, arrow labels, broken state) instead of 27 hand-drawn SVGs. It stacks vertically on phones.
- **Command drills** build their own World (faults, setup, warm-up ticks) and grade with the CLI normalizer. `<pod>` resolves to the drill's subject pod and `<any>` matches one token.
- **Read-only CLI commands** are logged as `cli/run` actions so missions can credit diagnostics. They never appear in the postmortem timeline.
- **Mission 2 objective (c)** checks that media-worker's memory request covers real usage (≥ 1Gi, limit ≤ 1.5 × request) and every pod is scheduled. The original "sum of requests ≤ allocatable" was already true under the fault, because the fault lowers requests.
- **Map edges** are quadratic curves routed around every other node and label; labels have a background halo. A unit test checks that no edge crosses another node or label in either layout.
- **Budgets**: a test keeps an all-faults tick under 8 ms, and CI fails if initial JS exceeds 400 KB gzip.

## 22. Phase 2 (Missions 4–7)

New World state, all with schema defaults so older saves and exports still load:

| Area | Model | Engine stage |
|---|---|---|
| CronJobs | `cluster.cronJobs`, owned by the ArgoCD app `platform-jobs-prod` (`kind: 'jobs'`, values in `apps/platform-jobs/prod/values.yaml`). Tasks: `pg-dump`, `s3-retention`, `s3-quota-scan`, `webhook-digest`. A simulated day is 6 ticks; hourly is 3. | `jobs` (new, after `kube`) |
| S3 | `bucket.lifecycle` (noncurrent days, expired delete markers) and `bucket.archive` (summarized history too large to list). The quota scan lists versions at 4,000 keys/s against its deadline. | `jobs` |
| Storage | `cluster.pvs`, `pvc.usedBy`/`status`, and `world.volumes` (cloud disks). Delete policy removes the disk with the claim; Retain leaves a Released PV and an unattached disk. | reducer |
| Secrets | `cluster.secrets`, `workload.secretRefs`, `pod.secretValues` (read at container start), `world.external` providers that check a credential. Stale pods fail their calls. | `kube` (pod start) and `metrics` |
| Databases | `data.databases` (pg-dev, pg-stage) with tables and indexes; `session.dbTunnels`. `psql -h localhost -p N` needs a tunnel; any other host is blocked by the security group. | `metrics` (bloat) |
| Obs-VM | `world.vms['obs-vm-01']` (UFW, reconcile timer and log). `ops/ansible/host_vars/obs-vm-01.yml`, `ops/obs-vm/prometheus.yml`, `ops/obs-vm/rules/slo.yml`, `ops/obs-vm/otel-gateway.yaml` are parsed and applied by the reconcile (every 10 ticks, or on `systemctl start`). Prometheus series = baseline + metric families not dropped. | `jobs` |

ArgoCD's controller now goes through `controllers/appSource.ts`, which handles desired state, drift, apply, and health per app kind, so the controller, CLI, and UI do not branch on kind.

Metrics added: `storage` (backup GB, noncurrent GB, orphaned GiB), `obs.sloQuerySec`, `obs.blockedExportEnvs`, and `slo.reportedBudgetPct` (what the SLO dashboard shows after the `sampling_baseline` correction).

Accuracy notes: span metrics are scraped from the gateway's Prometheus exporter, because `metric_relabel_configs` only applies to scraped samples. Dropping series does not bring deleted blocks back; the objective checks projected retention.
