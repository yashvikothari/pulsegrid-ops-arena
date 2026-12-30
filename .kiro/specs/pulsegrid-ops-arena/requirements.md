# Requirements: PulseGrid Ops Arena

## Introduction

PulseGrid Ops Arena is a client-side web app for learning DevOps and SRE. It teaches why each infrastructure layer exists (first principles), then lets learners practice with drills and solve live, simulated incidents in a war room. Everything runs in the browser. There is no backend, and all data is synthetic (see `.kiro/steering/project-rules.md`).

The app has four top-level modes:

1. **First-Principles Lab**: concept cards across 5 pillars.
2. **Fundamental Drills**: Request Flow Tracer, Blast Radius Predictor, Guided Command Logic.
3. **War-Room Missions**: a live simulator with map, CLI, ArgoCD, Grafana, and config editor. Phase 1 ships the engine plus Missions 1 to 3.
4. **Chaos Sandbox**: 6 independent synthetic faults you can toggle on and off.

### Glossary

| Term | Meaning |
|---|---|
| World | The in-memory simulated infrastructure state (clusters, services, edge config, git repo, ArgoCD apps, data layer, metrics). |
| Tick | One iteration of the simulation loop, every 2000 ms. |
| Fault | A named modifier that changes World behavior (for example "Traefik single replica"). |
| Objective | A mission goal checked against the World each tick. |
| Anti-pattern | A learner action that a mission flags as a bad practice (for example disabling ArgoCD selfHeal to make a manual edit stick). |
| Hint tiers | L1 Gentle Nudge, L2 First-Principles Clue, L3 Exact Step with explanation. |
| Practice Mode / Hardcore Mode | Difficulty settings. Hardcore hides the cheat-sheet and command chips and disables Level 3 hints. |
| MTTR | Mean time to recovery. Here: active (unpaused) seconds from mission start until all objectives are satisfied. |

---

## Requirement 1: Static SPA architecture and deployment

**User story:** As the maintainer, I want the app to deploy as static files on free hosting, so that it costs nothing to run and needs no server.

**Acceptance criteria**

1. THE app SHALL be built with React, Vite, TypeScript (strict), Tailwind CSS, Zustand, and Recharts.
2. THE app SHALL make no runtime network requests to any backend, WebSocket, database, or third-party API.
3. WHEN `npm run build` runs, THE build SHALL output a self-contained `dist/` directory that needs no environment variables.
4. THE repo SHALL include `vercel.json` that rewrites all paths to `/index.html`.
5. THE repo SHALL include `public/_redirects` containing `/*    /index.html   200`.
6. WHEN a user loads any deep link (for example `/missions/m1-selfheal-trap`) directly on Vercel or Netlify, THE app SHALL render that route.

## Requirement 2: Synthetic data compliance

**User story:** As the maintainer, I want all names, IPs, and credentials to be synthetic, so that the app never leaks or imitates real infrastructure.

**Acceptance criteria**

1. THE app SHALL use only the brand "PulseGrid" and the domains `pulsegrid.sim`, `stage.pulsegrid.sim`, and `dev.pulsegrid.sim` (including subdomains of these).
2. THE app SHALL use only private addresses inside `10.50.0.0/21` and public addresses inside `203.0.113.0/24` or `198.51.100.0/24`.
3. THE app SHALL use only these application service names: `pulse-web`, `pulse-api`, `media-worker`, `img-proxy`, `realtime-hub`, `auth-core`, `notify-svc`, `search-idx`, `events-olap`.
4. THE app SHALL display only obviously fake secrets that contain the literal `FAKE`.
5. THE test suite SHALL include a data-compliance test that scans every file under `src/data/` and fails on any IPv4 address outside the allowed ranges, any domain outside the allowed domains (excluding a fixed allow-list of tool documentation names), or any secret-like string without `FAKE`.

## Requirement 3: Navigation and responsive layout

**User story:** As a learner on a phone or a laptop, I want four clear top-level modes, so that I can always find where I am and switch quickly.

**Acceptance criteria**

1. THE app SHALL expose exactly four top-level modes: First-Principles Lab, Fundamental Drills, War-Room Missions, Chaos Sandbox.
2. WHILE the viewport is 768 px wide or more, THE app SHALL show the modes in a top navigation bar.
3. WHILE the viewport is under 768 px wide, THE app SHALL show the modes in a fixed bottom tab bar with icon and label.
4. THE app SHALL remain usable at a 360 px viewport width with no horizontal page scroll (the architecture map may pan inside its own container).
5. THE app SHALL give every interactive control a touch target of at least 44 × 44 px.
6. THE app SHALL support full keyboard navigation with visible focus styles.
7. THE app SHALL give each mode its own URL route so the browser back button works.
8. THE app SHALL provide a Settings panel reachable from every mode, with Practice/Hardcore toggle, reduced-motion toggle, export, import, and reset.

## Requirement 4: Persistence, export, and import

**User story:** As a learner, I want my progress saved and portable, so that I can resume later or move to another device.

**Acceptance criteria**

1. THE app SHALL persist learner progress (concept checks, drill results, mission results, hint usage, settings) to localStorage.
2. THE app SHALL persist the active mission or sandbox World snapshot so a page reload resumes it. Metric history MAY be dropped on reload.
3. WHEN the learner clicks Export, THE app SHALL download a JSON file containing a `schemaVersion` field and all persisted state.
4. WHEN the learner imports a JSON file, THE app SHALL validate it against the current schema before applying it.
5. IF an imported file fails validation, THEN THE app SHALL leave current state unchanged and show a specific error message.
6. WHEN the learner confirms Reset, THE app SHALL clear all persisted state.
7. IF localStorage is unavailable or full, THEN THE app SHALL keep running in memory and show a non-blocking warning.

## Requirement 5: Three-tier hint system

**User story:** As a learner, I want hints that start gentle and get specific, so that I can learn the reasoning instead of copying answers.

**Acceptance criteria**

1. THE app SHALL attach a hint set with exactly three tiers (L1 Gentle Nudge, L2 First-Principles Clue, L3 Exact Step) to every concept check, drill item, and mission objective.
2. THE app SHALL reveal hint tiers in order. L2 SHALL be locked until L1 is revealed, and L3 until L2 is revealed.
3. WHEN an L3 hint is shown, THE app SHALL show both the exact command or action and an explanation of why it works.
4. WHEN an L3 hint contains a command AND a terminal is open, THE app SHALL let the learner click the command to paste it into the terminal input without running it.
5. THE app SHALL record which tier was revealed for each item and include it in progress and mission scoring.
6. WHILE Hardcore Mode is on, THE app SHALL disable Level 3 (Exact Step) hints and explain that the learner must rely on diagnostics. Levels 1 and 2 SHALL stay available.

---

## Requirement 6: First-Principles Lab

**User story:** As a learner, I want short visual explanations of each infrastructure concept, so that I understand why it exists and what breaks without it.

**Acceptance criteria**

1. THE Lab SHALL group concepts into five pillars: Edge & Networking; Kubernetes & Containers; GitOps & Delivery; Data & Zero-Trust Access; Observability & SRE Math.
2. THE Lab SHALL include at least the concepts listed in Appendix A.
3. EACH concept card SHALL contain: a plain-English mental model, a small interactive diagram, a "What breaks if you misconfigure or remove this?" toggle, a 1-question check, and a 3-tier hint set.
4. WHEN the learner flips the "What breaks" toggle, THE card's diagram SHALL change to show the broken state and a short explanation of the failure mechanism.
5. WHEN the learner answers the check, THE app SHALL show whether the answer is correct and a first-principles explanation for every option.
6. THE Lab SHALL show per-pillar progress (concepts checked correctly / total).
7. THE Lab SHALL link each concept to the drills and missions that use it.

## Requirement 7: Request Flow Tracer drill

**User story:** As a learner, I want to click hops in the order a request travels, so that I build an accurate mental model of the request path.

**Acceptance criteria**

1. THE Tracer SHALL include the 5 scenarios in Appendix B.
2. THE Tracer SHALL show a hop board that contains every correct hop plus at least two distractor hops, in shuffled positions.
3. WHEN the learner clicks the correct next hop, THE app SHALL append it to the traced path and animate the packet to it.
4. WHEN the learner clicks a wrong hop, THE app SHALL not advance and SHALL show first-principles feedback specific to that hop (for example "The L4 LB cannot route by URL path. It only sees IP and port.").
5. WHEN the path is complete, THE app SHALL show the full path with a one-line explanation per hop and the number of mistakes.
6. WHERE a scenario has two variants (cache HIT and MISS), THE Tracer SHALL require both variants to complete the scenario.

## Requirement 8: Blast Radius Predictor drill

**User story:** As a learner, I want to predict the consequences of a change, so that I learn to reason about blast radius before acting.

**Acceptance criteria**

1. THE Predictor SHALL include the 10 scenarios in Appendix C.
2. EACH scenario SHALL present a short setup, a proposed action, and 3 or 4 "What happens next?" options.
3. WHEN the learner answers, THE app SHALL reveal the correct outcome, the mechanism behind it, the affected components (highlighted on a mini topology), and a safer alternative.
4. EACH scenario SHALL have a 3-tier hint set.

## Requirement 9: Guided Command Logic drill

**User story:** As a learner, I want to choose or type the right diagnostic command for a goal, so that I connect intent to tooling.

**Acceptance criteria**

1. THE drill SHALL include the 8 drills in Appendix D.
2. EACH drill SHALL state a goal and accept either a clicked command chip or a typed command.
3. THE app SHALL accept a typed command when it parses to the same normalized command as an accepted answer (flag order and `--flag=value` vs `--flag value` do not matter).
4. WHEN the answer is accepted, THE app SHALL show simulated output from the same CLI engine used in missions and explain which output field answers the goal.
5. WHEN the answer is wrong, THE app SHALL explain why that command does not answer the goal.

---

## Requirement 10: Simulation engine

**User story:** As a learner, I want a live system that reacts to my actions, so that troubleshooting feels real.

**Acceptance criteria**

1. THE engine SHALL advance the World once every 2000 ms using a single `setInterval`.
2. THE engine SHALL run each tick in this order: apply faults, run controllers (ArgoCD reconciliation, Rollouts, Kubernetes scheduling and OOM), compute metrics, append metric history, evaluate mission objectives and anti-patterns, emit events.
3. THE engine SHALL generate metrics with a seeded pseudo-random generator so that the same seed and actions produce the same results.
4. THE engine SHALL keep at least 150 points (5 minutes) of metric history per series in a ring buffer.
5. THE engine SHALL support pause, resume, and reset. WHILE paused, ticks and the MTTR clock SHALL stop.
6. WHEN the browser tab is hidden, THE engine SHALL pause automatically and resume when visible.
7. THE engine SHALL model three clusters: `dev-k3s` (k3s, Flannel CNI, hosts the single ArgoCD instance), `stage` (managed, Calico CNI), and `prod` (managed, Cilium CNI).
8. THE engine SHALL model the data layer (Teleport bastion, PgBouncer, Stunnel, managed Postgres, Redis, ClickHouse, OpenSearch, S3) and the Obs-VM (OTel Collector, Prometheus, Loki, Tempo, Grafana).
9. THE engine SHALL apply learner actions from any surface (CLI, ArgoCD tree, config editor, sandbox) through one action dispatcher so that every surface sees the same state.

## Requirement 11: Clickable architecture map

**User story:** As a learner, I want a live map of the system, so that I can see where things are failing and jump to the right tool.

**Acceptance criteria**

1. THE map SHALL be an SVG showing: Users → DNS → CDN/WAF → L4 LB → Traefik → 3 clusters (dev-k3s with ArgoCD, stage, prod) → Data Layer (Bastion/Teleport → Postgres, Redis, ClickHouse, OpenSearch, S3) → Obs-VM (OTel → Prometheus/Loki/Tempo → Grafana).
2. THE map SHALL color each node by health (healthy, degraded, down) and update every tick.
3. THE map SHALL animate traffic on edges with intensity proportional to request rate, unless reduced motion is on.
4. WHEN the learner clicks or taps a node, THE app SHALL open a popover with that node's key live metrics and open the most relevant workbench tab (Appendix E mapping).
5. WHILE the viewport is under 768 px wide, THE map SHALL use a vertical layout and support pan and pinch-zoom inside its container.
6. EACH node SHALL have an accessible name and be reachable by keyboard.

## Requirement 12: CLI terminal

**User story:** As a learner, I want a realistic terminal, so that I practice the commands I would use in a real incident.

**Acceptance criteria**

1. THE terminal SHALL support the command families in Appendix F: `kubectl --context=dev|stage|prod`, `kubectl argo rollouts`, `argocd`, `git`, `curl`, `dig`, `tsh`, `psql`, `aws s3`/`aws s3api`, `docker`, plus `help`, `clear`, `history`.
2. THE terminal SHALL keep command history navigable with the Up and Down keys.
3. WHEN the learner presses Tab, THE terminal SHALL complete the current token from the command grammar and live World names (contexts, pods, apps, rollouts, buckets). WHEN several completions match, it SHALL list them.
4. WHEN a command is unknown or malformed, THE terminal SHALL print a usage message and a "did you mean" suggestion when one is within edit distance 2.
5. WHEN a command changes the World (for example `kubectl scale`, `argocd app sync`, `git revert`), THE change SHALL go through the action dispatcher and be logged for anti-pattern detection.
6. WHILE in Practice Mode, THE terminal SHALL show a clickable Command Cheat-Sheet grouped by family. Clicking an entry SHALL paste it into the input.
7. WHILE in Hardcore Mode, THE terminal SHALL hide the cheat-sheet and command chips, and Level 3 hints SHALL be disabled (R5.6). Tab completion SHALL remain.
8. `tsh login` SHALL be required before `psql` works in a session. Before login, `psql` SHALL fail with a message explaining short-lived certificates.

## Requirement 13: Mini ArgoCD app tree

**User story:** As a learner, I want to see GitOps state per environment, so that I understand the difference between desired and live state.

**Acceptance criteria**

1. THE ArgoCD tab SHALL list applications per environment (dev, stage, prod) with sync status (Synced, OutOfSync, Syncing) and health (Healthy, Progressing, Degraded, Suspended, Missing).
2. EACH app SHALL expand into a resource tree (Application → Rollout or Deployment → ReplicaSet → Pods, plus Services and NetworkPolicies).
3. THE tab SHALL provide auto-sync and selfHeal toggles, a Sync button, and a Diff view showing desired (git) vs live fields.
4. WHILE auto-sync and selfHeal are on AND live state drifts from git, THE engine SHALL revert the live state on the next tick and log a "selfHeal reverted drift" event.
5. WHEN a sync starts, THE app SHALL show Syncing for 3 seconds, then apply desired state and show the result.

## Requirement 14: Live Grafana view

**User story:** As a learner, I want live dashboards, so that I can confirm symptoms and verify fixes.

**Acceptance criteria**

1. THE Grafana tab SHALL show Recharts panels that update every tick: CPU usage vs request vs limit, Memory usage vs limit, CDN Cache Hit %, Origin p99 latency, HTTP 5xx rate, and SLO error budget remaining with burn rate.
2. THE tab SHALL let the learner pick environment and service for the CPU and memory panels.
3. THE tab SHALL show a time window selector of 1 or 5 minutes.
4. THE error-budget panel SHALL compute burn rate as (observed error rate) / (1 − SLO target), with SLO target 99.9% by default, and SHALL show the 14.4× fast-burn threshold line.
5. THE charts SHALL disable Recharts animation so a 2 s update stays smooth on mobile.

## Requirement 15: Edge and GitOps config editor

**User story:** As a learner, I want to change edge settings and Helm values, so that I fix incidents the declarative way.

**Acceptance criteria**

1. THE editor SHALL provide toggles and selects for: CDN proxy mode (DNS-only, Proxied), cache key query-string handling, Vary header handling, `/imgproxy` edge cache rule, WAF mode per rule (Off, Log, Block), Bot management (Off, On), and S3 bucket versioning.
2. Edge changes SHALL apply on the next tick and be logged as actions.
3. THE editor SHALL show a `values.yaml` per environment and app in an editable text area with line numbers.
4. WHEN the learner clicks Commit & Push, THE app SHALL validate the YAML. IF it is invalid, THEN THE app SHALL show the parse error with line number and not commit.
5. WHEN a valid commit is pushed, THE app SHALL add a commit to the simulated git log, mark the ArgoCD app OutOfSync, and, if auto-sync is on, complete a simulated sync after 3 seconds.
6. THE editor SHALL show a diff of the pending change before commit.

## Requirement 16: Mission framework

**User story:** As a learner, I want structured incidents with clear goals and scoring, so that I can measure my improvement.

**Acceptance criteria**

1. EACH mission SHALL be defined in its own data file under `src/data/missions/` with: id, title, briefing, initial World patch, active faults, objectives (each with a check and a 3-tier hint set), anti-pattern detectors, par MTTR, a root-cause checkpoint question, and postmortem content.
2. THE mission screen SHALL use a split layout on viewports 1024 px wide or more (map left, workbench right) and a tabbed switcher (Map, Terminal, ArgoCD, Grafana, Config, Objectives) under 1024 px.
3. THE mission SHALL show a briefing modal before the clock starts, with a "Start incident" button.
4. THE objectives panel SHALL show each objective as pending or met, re-evaluated every tick.
5. An objective SHALL count as met only after its check passes for 3 consecutive ticks, so that a brief recovery does not count.
6. WHEN all objectives are met, THE engine SHALL stop the MTTR clock and open the Root Cause Checkpoint.
7. THE learner SHALL be able to abandon a mission. An abandoned mission SHALL not record a rank.

## Requirement 17: Mission 1, GitOps selfHeal rollback trap and stuck Blue-Green rollout

**User story:** As a learner, I want to experience why imperative rollbacks fail under GitOps, so that I learn to roll back through git.

**Acceptance criteria**

1. THE mission SHALL start with prod `pulse-api` on image tag `v2.4.1`, which returns about 8% HTTP 500, managed by an Argo Rollout with Blue-Green strategy and `autoPromotionEnabled: false`, and ArgoCD auto-sync and selfHeal on.
2. WHEN the learner runs `kubectl set image`, `kubectl rollout undo`, or `kubectl edit`-style patches against prod `pulse-api`, THE engine SHALL apply the change and then revert it on the next tick through selfHeal, logging the event.
3. THE mission SHALL record "imperative change fought GitOps" as an anti-pattern if the learner tries an imperative rollback more than once.
4. THE mission SHALL record "disabled selfHeal in prod" as an anti-pattern if the learner turns selfHeal off for the prod app.
5. WHEN the learner reverts the tag-bump commit (`git revert <sha>` then `git push`, or the config editor), THE engine SHALL sync and create a new preview ReplicaSet for `v2.4.0` while the Rollout stays Paused waiting for promotion.
6. WHEN the learner runs `kubectl argo rollouts promote pulse-api --context=prod`, THE engine SHALL switch the active service to the preview ReplicaSet.
7. Objectives: (a) prod `pulse-api` live tag equals git tag `v2.4.0`; (b) Rollout is Healthy with the active selector on the `v2.4.0` ReplicaSet; (c) prod 5xx rate below 0.5%.
8. THE checkpoint question SHALL test why selfHeal reverted the manual rollback (git is the desired state, the controller reconciles live to desired).

## Requirement 18: Mission 2, Flannel vs Calico NetworkPolicy split and stage memory overcommit

**User story:** As a learner, I want to see how dev and stage differ in enforcement and resource limits, so that I stop trusting tests in an environment that cannot fail them.

**Acceptance criteria**

1. THE mission SHALL start with a default-deny ingress NetworkPolicy on `auth-core` that was tested on `dev-k3s` (Flannel, which does not enforce it) and promoted to `stage` (Calico, which enforces it). As a result, stage `pulse-api` → `auth-core` connections time out and stage logins fail.
2. THE mission SHALL also start with stage `media-worker` set to memory request 256Mi and limit 2Gi on 4 replicas, on nodes with 4Gi allocatable each, so that the node overcommits and pods get OOMKilled or evicted under load.
3. `kubectl get networkpolicy` SHALL show the policy in both dev and stage. `curl` from a `pulse-api` pod SHALL succeed in dev and time out in stage.
4. `kubectl describe pod` on a killed `media-worker` SHALL show `Last State: Terminated, Reason: OOMKilled, Exit Code: 137`. `kubectl describe node` SHALL show allocated limits above 100%.
5. THE mission SHALL record "deleted the NetworkPolicy" as an anti-pattern (it removes protection instead of adding an allow rule).
6. THE mission SHALL record "raised limits without raising requests" as an anti-pattern.
7. Objectives: (a) stage `pulse-api` can reach `auth-core` on port 8443 while a default-deny policy stays in place; (b) no OOM kills in stage for 10 ticks with every `media-worker` pod ready; (c) `media-worker` memory requests cover real usage (request ≥ 1Gi, limit ≤ 1.5 × request) and every pod is scheduled.
8. THE checkpoint question SHALL test why the policy passed in dev (Flannel has no NetworkPolicy enforcement).

## Requirement 19: Mission 3, CDN 504 image storm

**User story:** As a learner, I want to untangle an incident with several interacting causes, so that I learn to separate root causes from symptoms.

**Acceptance criteria**

1. THE mission SHALL start with these concurrent conditions: CDN cache hit ratio about 14% because the cache key includes all query strings and `Vary: User-Agent` is honored; `img-proxy` S3 fetch p99 about 2.5 s; Traefik running 1 replica at CPU limit; a WAF rule in Block mode with false positives on signed `/imgproxy` URLs, which causes client retries; and a crawler running on the dev k3s VM (public IP `198.51.100.31`) crawling prod image URLs with unique query strings.
2. THE engine SHALL produce edge 504s when origin latency exceeds the 10 s CDN origin timeout under queueing at Traefik.
3. `curl -I https://pulsegrid.sim/imgproxy/...` SHALL show cache status headers (`x-cache: MISS`), `vary`, and `age` so the learner can diagnose cache misses.
4. THE mission SHALL record "scaled img-proxy only" as an anti-pattern if the learner scales `img-proxy` before addressing cache hit ratio, and "disabled WAF entirely" if all WAF rules are set to Off.
5. Objectives: (a) CDN cache hit at or above 85%; (b) edge 504 rate below 1%; (c) origin p99 below 800 ms; (d) Traefik at 2 or more ready replicas (set through `values.yaml`); (e) no WAF false-positive blocks on `/imgproxy`, with the rule in Log mode or with a path exception.
6. Blocking the dev crawler through Bot management SHALL lower origin load but SHALL not be required to win. THE postmortem SHALL credit it as a contributing-factor fix.
7. THE checkpoint question SHALL test which single change had the most effect and why (cache key normalization removes origin load, so the other symptoms shrink).

## Requirement 20: Root Cause Checkpoint and SRE postmortem

**User story:** As a learner, I want a reflective wrap-up, so that I remember the mechanism and not only the fix.

**Acceptance criteria**

1. WHEN all objectives are met, THE app SHALL show a single-question First-Principles Root Cause Checkpoint with 4 options and an explanation for each.
2. AFTER the checkpoint, THE app SHALL show a postmortem card with: MTTR (mm:ss), par MTTR, rank (S, A, or B), hints used per tier, anti-patterns committed, anti-patterns avoided, timeline of key actions, root cause summary, and contributing factors.
3. THE rank SHALL be computed as follows:
   - **S**: MTTR ≤ par, zero anti-patterns, checkpoint correct, and no L3 hints used.
   - **A**: MTTR ≤ 2 × par, at most one anti-pattern, and checkpoint correct.
   - **B**: any other completed mission.
4. THE app SHALL store the best rank and best MTTR per mission and show them on the mission list.
5. THE learner SHALL be able to copy the postmortem as Markdown.

## Requirement 21: Chaos Sandbox

**User story:** As a learner, I want to break things on purpose and watch the effects, so that I learn the causal links between components.

**Acceptance criteria**

1. THE Sandbox SHALL provide 6 independent fault toggles (Appendix G), each with a short mechanism explanation.
2. WHEN a fault is toggled, THE effect SHALL appear on the map and Grafana panels within 2 ticks.
3. Faults SHALL combine. Enabling several SHALL stack their effects without errors.
4. THE Sandbox SHALL show which map nodes and metrics each active fault affects.
5. THE Sandbox SHALL provide a "Reset to healthy" button.
6. THE Sandbox SHALL reuse the same engine, map, and Grafana components as War-Room Missions. The terminal SHALL be available for inspection.

## Requirement 22: Quality, performance, and testing

**User story:** As the maintainer, I want the app to be fast and tested, so that I can change content safely.

**Acceptance criteria**

1. THE production bundle SHALL be at most 400 KB gzipped for initial JavaScript. Mission and drill routes MAY be lazy-loaded.
2. A tick (engine update plus React render) SHALL take under 16 ms on a mid-range mobile device profile in Chrome DevTools.
3. THE repo SHALL include Vitest unit tests for: CLI tokenizer and parser, each command family handler, engine tick order, ArgoCD selfHeal reconciliation, OOM and NetworkPolicy logic, CDN cache math, burn-rate math, scoring, schema validation, and data compliance.
4. THE repo SHALL include a test per mission that replays a known-good action script and asserts all objectives are met and rank S is reachable.
5. THE repo SHALL include `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build` scripts, all passing.
6. THE app SHALL meet WCAG 2.1 AA color contrast. Health states SHALL not rely on color alone (icons or labels too).

---

## Requirement 23: Phase 2 missions and drills

**User story:** As a learner who finished Missions 1–3, I want incidents about storage cost, zero-trust database access, observability retention, and configuration drift, so that I practice the day-2 problems that cause the most toil.

**Acceptance criteria**

1. THE app SHALL add Missions 4–7 using the existing mission schema, each with 3-tier hints per objective, Hardcore support, diagnostic credits, live objectives, a root-cause checkpoint, and a postmortem:
   - **Mission 4, Phantom Storage Bill**: `bucket-quota-monitor` CronJob Degraded in ArgoCD because listing a versioned bucket times out; the backup bucket grows although `backup-retention` runs (delete markers, noncurrent versions); five orphaned PVCs (Retain and Delete) after a v1 to v2 rename. Win: lifecycle expiration for noncurrent versions, a passing monitor run, and safe removal of unused claims, PVs, and volumes.
   - **Mission 5, Zero-Trust Bloat Hunt**: direct port 5432 is blocked. Win: `tsh login` plus `tsh proxy db`, read-only `pg_stat_user_tables` and `pg_stat_user_indexes` on pg-dev and pg-prod, fix dev bloat (autovacuum back on, plain VACUUM), and set OpenSearch replicas to 0 on the single node.
   - **Mission 6, Missing 30-Day SLO**: 80GB TSDB size cap reached in about 25 days by two high-cardinality histograms, and a `sampling_baseline` recording rule (0.5) that does not match the gateway's 10% tail sampling. Win: drop the histogram series at scrape time and align the rule, applied through the Ansible reconcile.
   - **Mission 7, Drift & Secret Audit**: a hand-made UFW rule reverted by the hourly `reconcile.sh`, a plaintext webhook URL in Helm values, and a rotated token that needs a Secret patch plus a rollout restart. Win: patch and restart, move the webhook to a Secret reference in git, and commit the firewall rule to the Ansible host vars.
2. THE replay suite SHALL prove every solution reaches rank S within par and every listed trap is flagged.
3. THE app SHALL add 5 Request Flow Tracer, 5 Blast Radius, and 4 Guided Command drills for these concepts (totals 10, 15, 12).
4. THE initial JS bundle SHALL stay under 400 KB gzip and a tick with every fault active SHALL stay under 8 ms.

## Appendix A: Lab concepts (minimum set)

**Pillar 1: Edge & Networking**
1. DNS-only vs Proxied records
2. CDN cache, cache key, and `Vary` explosion
3. WAF modes (Off, Log, Block) and false positives
4. L4 TCP load balancer vs L7 Traefik Ingress
5. TLS termination points (edge, origin, pod)
6. VPC subnets (public vs private) in `10.50.0.0/21`
7. NAT gateway egress IP vs VM public IP
8. Cloud Security Groups vs host UFW

**Pillar 2: Kubernetes & Containers**
1. Requests vs Limits (CPU throttling vs memory OOMKill)
2. Multi-cluster topology (dev k3s vs managed stage and prod)
3. CNI differences (Flannel without NetworkPolicy vs Calico/Cilium enforcement)
4. StatefulSets and stable identity
5. PVCs and Reclaim Policy (Retain vs Delete)
6. PodDisruptionBudgets

**Pillar 3: GitOps & Delivery**
1. Imperative `kubectl` vs declarative ArgoCD reconciliation (auto-sync, selfHeal)
2. CI tag-bump flow
3. Build-time env baking (`NEXT_PUBLIC_*`) vs runtime Secrets
4. Rolling Update vs Argo Rollouts Blue-Green
5. Personal access token (PAT) blast radius

**Pillar 4: Data & Zero-Trust Access**
1. Teleport short-lived certs → PgBouncer pooling → Stunnel TLS → managed Postgres
2. MVCC, autovacuum, and table bloat
3. S3 Versioning and delete markers
4. Single-node OpenSearch yellow status (unassigned replicas)

**Pillar 5: Observability & SRE Math**
1. OTLP push vs Prometheus scrape
2. Cardinality and TSDB retention (time cap vs size cap)
3. Tail-sampling vs a `sampling_baseline` recording rule
4. SLO, error budget, and burn rate

## Appendix B: Request Flow Tracer scenarios

| # | Scenario | Correct hop order |
|---|---|---|
| 1 | HTTPS API call to `https://pulsegrid.sim/api/v1/feed` | User → DNS resolver → CDN/WAF edge (TLS terminate) → L4 LB (TCP pass-through) → Traefik (TLS terminate, Host/path route) → `pulse-api` Service → `pulse-api` Pod |
| 2a | Cached image, HIT | User → DNS resolver → CDN edge (cache HIT, return) |
| 2b | Cached image, MISS | User → DNS resolver → CDN edge (MISS) → L4 LB → Traefik → `img-proxy` Pod → S3 bucket → back to CDN (store) |
| 3 | `/imgproxy` edge rule | User → DNS resolver → CDN edge rule match `/imgproxy/*` (cache key normalized) → L4 LB → Traefik → `img-proxy` → S3 via VPC endpoint |
| 4 | Zero-trust DB query | Engineer laptop → `tsh login` (Teleport proxy issues short-lived cert) → Teleport DB agent on bastion → PgBouncer → Stunnel (TLS) → Managed Postgres |
| 5 | OTLP telemetry pipeline | `pulse-api` OTel SDK → OTel Collector on Obs-VM → tail-sampling processor → Tempo (traces) / Prometheus (metrics via remote-write) / Loki (logs) → Grafana query |

Distractors include: NAT gateway, Redis, ArgoCD, Security Group, Prometheus scrape target, OpenSearch.

## Appendix C: Blast Radius Predictor scenarios

1. Detach the private subnet NAT gateway.
2. `kubectl edit` a prod Deployment while ArgoCD auto-sync with selfHeal is on.
3. Test a default-deny NetworkPolicy only on Flannel dev, then promote.
4. Enable S3 Versioning, then run `aws s3 rm --recursive`.
5. Switch a WAF rule from Log to Block while it has known false positives.
6. Delete a PVC whose StorageClass has `reclaimPolicy: Delete`.
7. Set a PDB `minAvailable` equal to replica count, then drain a node.
8. Change `NEXT_PUBLIC_API_URL` in a runtime Kubernetes Secret without rebuilding.
9. A CI PAT with org-wide repo write scope leaks.
10. A label cardinality explosion with Prometheus retention size cap 10 GB and time cap 30 d.

## Appendix D: Guided Command Logic drills

| # | Goal | Accepted command(s) |
|---|---|---|
| 1 | Find why a `media-worker` pod keeps restarting | `kubectl --context=stage describe pod <pod>` |
| 2 | Check whether the CDN served an image from cache | `curl -I https://pulsegrid.sim/imgproxy/<path>` |
| 3 | Check whether `pulsegrid.sim` is proxied or DNS-only | `dig +short pulsegrid.sim` |
| 4 | Preview what ArgoCD will change before syncing | `argocd app diff pulse-api-prod` |
| 5 | Check whether `pulse-web` is CPU-throttled | `kubectl --context=prod top pod -l app=pulse-web` |
| 6 | Find tables with heavy dead-tuple bloat | `psql -c "SELECT relname, n_dead_tup FROM pg_stat_user_tables ORDER BY n_dead_tup DESC"` |
| 7 | List object versions to recover a deleted file | `aws s3api list-object-versions --bucket pulsegrid-media-prod --prefix <key>` |
| 8 | Check why a Blue-Green rollout is not finishing | `kubectl argo rollouts get rollout pulse-api --context=prod` |

## Appendix E: Map node → workbench tab

| Node | Opens tab |
|---|---|
| Users, DNS, CDN/WAF | Config (Edge) |
| L4 LB, Traefik | Grafana (origin latency) |
| Cluster nodes (dev-k3s, stage, prod) | Terminal with `--context` preset |
| ArgoCD (on dev-k3s) | ArgoCD |
| Bastion/Teleport, Postgres, Redis, ClickHouse, OpenSearch, S3 | Terminal |
| OTel, Prometheus, Loki, Tempo, Grafana | Grafana |

## Appendix F: Supported CLI commands (minimum)

- `kubectl [--context=dev|stage|prod] [-n ns]`: `get pods|deploy|svc|nodes|networkpolicy|pvc|pdb|events`, `describe pod|node|deploy`, `logs <pod>`, `top pod|node`, `scale`, `set image`, `rollout status|undo`, `patch`, `config get-contexts|use-context`, `exec <pod> -- curl <url>`
- `kubectl argo rollouts`: `get rollout`, `promote`, `abort`, `retry`, `status`
- `argocd app`: `list`, `get`, `diff`, `sync`, `history`, `set --self-heal|--auto-prune|--sync-policy`
- `git`: `status`, `log`, `show`, `diff`, `revert`, `commit -m`, `push`
- `curl [-I|-v] <url>`
- `dig [+short] <name>`
- `tsh`: `login`, `status`, `ls`, `db ls`, `db login`, `db connect`
- `psql -c "<query>"` for a fixed set of queries (`pg_stat_user_tables`, `pg_stat_activity`, `SHOW POOLS`, `VACUUM`)
- `aws s3 ls|rm|cp`, `aws s3api get-bucket-versioning|list-object-versions`
- `docker ps|logs|inspect|stats` (Obs-VM containers)
- `help [cmd]`, `clear`, `history`

## Appendix G: Chaos Sandbox faults

| # | Fault | Mechanism shown | Visible effect |
|---|---|---|---|
| 1 | Cache key explosion (`Vary: User-Agent` plus all query strings) | Every variant is a separate cache object, so the edge rarely hits | Cache hit % drops, origin RPS and p99 rise |
| 2 | Private NAT gateway detached | Private subnets lose their default route to the internet | Outbound calls from pods (webhooks, external S3 endpoint) fail. Inbound is unaffected |
| 3 | Traefik scaled to 1 replica | All L7 routing queues on one pod at its CPU limit | Origin p99 rises, 502/504 appear |
| 4 | Stage memory overcommit | Limits sum above node allocatable, so the kernel OOM-kills under pressure | Pod restarts, OOMKilled events, stage 5xx |
| 5 | Postgres autovacuum disabled | Dead tuples accumulate under MVCC, so scans read bloated pages | DB query latency and `pulse-api` p99 rise over time |
| 6 | Prometheus cardinality explosion | Series count grows, size cap is hit before time cap | TSDB size grows, effective retention drops, Obs-VM memory rises |
