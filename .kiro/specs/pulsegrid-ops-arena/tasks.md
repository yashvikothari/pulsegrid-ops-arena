# Implementation Tasks: PulseGrid Ops Arena (Phase 1)

Tasks are ordered so that each one builds on the last and ends in a working, tested state. References: **R#** = `requirements.md`, **D§** = `design.md` section.

Phase 1 scope: the full app shell, Lab, Drills, Chaos Sandbox, simulation engine, and War-Room Missions 1 to 3.

---

## 1. Project scaffold and deployment

- [x] 1.1 Scaffold Vite + React 18 + TypeScript (strict) and add Tailwind, ESLint, Prettier, and Vitest with jsdom. Add `lint`, `typecheck`, `test`, `build`, and `preview` scripts. _R1.1, R22.5_
- [x] 1.2 Add `vercel.json` SPA rewrite and `public/_redirects`. Confirm that `npm run build && npx vite preview` serves a deep link. _R1.3–R1.6, D§18_
- [x] 1.3 Add a GitHub Actions workflow that runs lint, typecheck, test, and build on pull requests. _R22.5_
- [x] 1.4 Write the README skeleton: overview, local dev, deploy to Vercel/Netlify, content authoring guide placeholder. _D§18_

## 2. Synthetic data foundation and content types

- [x] 2.1 Create `src/data/network.ts` with the CIDR plan, public IPs, hostnames, buckets, and the service catalogue. _R2.1–R2.3, D§5_
- [x] 2.2 Create `src/types/content.ts` with `HintSet`, `QuizQuestion`, `ConceptDef`, `TracerScenario`, `BlastScenario`, `CommandDrill`, `FaultDef`, and `MissionDef`. _D§11_
- [x] 2.3 Write `tests/compliance.test.ts`: IPv4 range check, domain allow-list, secret-shape check requiring `FAKE`. _R2.5_
- [x] 2.4 Write `tests/content.test.ts`: every hint set has non-empty L1, L2, and L3 (`text` + `why`), every quiz has explanations for all options, and IDs are unique. _R5.1, D§19_

## 3. App shell, navigation, and settings

- [x] 3.1 Set up the router with the routes in D§4, lazy-load mode routes, and add a 404 page. _R3.1, R3.7, R22.1_
- [x] 3.2 Build `AppShell` with `TopNav` (≥ 768 px) and a fixed `BottomTabs` bar (< 768 px) with safe-area padding. _R3.2–R3.5_
- [x] 3.3 Build the shared UI kit: Button, Card, Tabs, Modal, Sheet, Badge, Toggle, Toast. Use 44 px minimum targets and visible focus rings. _R3.5, R3.6, R22.6_
- [x] 3.4 Create `settingsStore` (Practice/Hardcore, reduced motion, last route) and the Settings sheet. _R3.8_
- [x] 3.5 Write tests: nav switches at 768 px; every route renders. _R3_

## 4. Persistence, export, and import

- [x] 4.1 Add a safe storage wrapper with in-memory fallback and a one-time warning toast. _R4.7, D§14_
- [x] 4.2 Create `progressStore` with `persist` (versioned, `migrate`). _R4.1_
- [x] 4.3 Define the zod `ExportSchema`. Implement Export (Blob download) and Import (2 MB limit, validate, atomic replace, error message). Add Reset with confirmation. _R4.3–R4.6_
- [x] 4.4 Write tests: export → import round trip; invalid file leaves state unchanged; quota error falls back to memory. _R22.3_

## 5. Hint ladder and quiz components

- [x] 5.1 Build `HintLadder` with ordered unlock, L3 command chip, and "Paste to terminal" through `terminalBus`. Record usage. _R5.2–R5.5_
- [x] 5.2 Build `Quiz` with single choice and per-option explanations after answering. _R6.5, R8.3_
- [x] 5.3 Write tests: L2 locked until L1 is revealed; L3 locked until L2; usage is recorded. _R5.2_

## 6. Simulation core: World, actions, reducer

- [x] 6.1 Write `sim/world/types.ts` and `initialWorld(seed)` with a healthy baseline for all 3 clusters, 9 services, edge, git repo (seeded commits and `values.yaml` per app/env), ArgoCD apps, data layer, and Obs-VM. _R10.7, R10.8, D§6_
- [x] 6.2 Write `selectors.ts`: `desiredFor` (memoized YAML parse per sha), `liveFor`, `drift`, `nodeHealth`, `canReach`. _D§6, D§8.4_
- [x] 6.3 Write the `Action` union and `reduce()` with immer. Append to `actionLog` and `events`. _R10.9, D§7_
- [x] 6.4 Implement git actions: edit file, commit, revert (inverse patch), push. _R15.5, D§10_
- [x] 6.5 Write tests for every action type, including git revert correctness. _R22.3_

## 7. Simulation engine: tick, controllers, metrics

- [x] 7.1 Add `rng.ts` (mulberry32 with state kept in World) and a `history.ts` ring buffer (150 points per series). _R10.3, R10.4_
- [x] 7.2 Write `controllers/argocd.ts`: drift detection, selfHeal revert with event, autoSync starting a 3 s sync, `syncComplete`. _R13.4, R13.5_
- [x] 7.3 Write `controllers/rollouts.ts`: Blue-Green preview RS, `Paused - BlueGreenPause` when `autoPromotionEnabled=false`, promote, abort, retry. _R17.5, R17.6_
- [x] 7.4 Write `controllers/kube.ts`: pod reconciliation, CPU throttling, OOMKill when usage > limit, node overcommit kills, Pending when requests > allocatable, NetworkPolicy enforcement by CNI. _R18.1–R18.4_
- [x] 7.5 Write `metrics/edge.ts` and `metrics/origin.ts`: cache hit model, WAF false positives and retries, Traefik queueing, S3 latency, 504 logistic. _R19.2, D§8.3_
- [x] 7.6 Write `metrics/resources.ts`, `metrics/slo.ts` (burn rate, budget with time scale), `metrics/data.ts` (dead tuples), and `metrics/obs.ts` (series and retention). _R14.4, D§8.3_
- [x] 7.7 Write `engine/tick.ts` with the fixed stage order. _R10.2_
- [x] 7.8 Write tests: stage order; determinism; selfHeal revert; Blue-Green pause and promote; OOM; NetworkPolicy by CNI; cache hit at 14% and 89%; latency monotonic in ρ; burn rate; retention. _R22.3_

## 8. Simulation store and loop

- [x] 8.1 Create `simStore`: World (persisted without history), history (memory only), `dispatch`, `start`/`stop`/`reset`, single-interval guard. _R10.1, R10.5, R4.2_
- [x] 8.2 Add the 3 s sync timer that pauses and resumes with the loop, and auto-pause on `visibilitychange`. _R10.6, R13.5_
- [x] 8.3 Write tests with fake timers: one interval only; pause stops ticks and MTTR; sync completes 3 s after start. _R22.3_

## 9. Faults

- [x] 9.1 Write `data/faults.ts` with the 6 faults (inject, revert, modifiers, affects, mechanism text). _R21.1, D§9_
- [x] 9.2 Write tests: each fault changes its metrics within 2 ticks; all 6 together run without errors; revert restores baseline. _R21.2, R21.3_

## 10. CLI engine

- [x] 10.1 Write `tokenize.ts`, `parse.ts` (global flags, `--k=v` / `--k v`), and `normalize.ts`. _R9.3, D§10_
- [x] 10.2 Write `registry.ts`, `complete.ts` (static and World-driven completers), and `suggest.ts` (edit distance ≤ 2). _R12.3, R12.4_
- [x] 10.3 Write the `kubectl` handlers (get, describe, logs, top, scale, set image, rollout, patch, config, exec curl) with kubectl-style tables. _App. F_
- [x] 10.4 Write the `kubectl argo rollouts` and `argocd app` handlers. _App. F_
- [x] 10.5 Write the `git`, `curl` (cache headers, WAF 403, 504, timeouts), and `dig` (proxied vs DNS-only) handlers. _App. F, R19.3_
- [x] 10.6 Write `tsh` (login gating and expiry) and `psql` (fixed query set, VACUUM). _R12.8_
- [x] 10.7 Write `aws s3` / `s3api` (versioning, delete markers, list-object-versions) and `docker` (Obs-VM containers). Add builtins: help, clear, history, and the "not simulated" fallback. _App. F, D§19_
- [x] 10.8 Write tests: tokenizer and parser edge cases; normalize equivalence; completion; suggestions; a golden output per family; actions emitted for mutating commands. _R22.3_

## 11. Workbench components

- [x] 11.1 Build `Terminal`: scrollback log, input, history (Up/Down), Tab, Ctrl+L, Ctrl+C, mobile key chips, cheat-sheet in Practice Mode only, `terminalBus` paste. _R12.2, R12.3, R12.6, R12.7_
- [x] 11.2 Build `ArgoTree`: env filter, sync/health badges, resource tree, autoSync/selfHeal toggles, Sync, Diff modal. _R13.1–R13.3_
- [x] 11.3 Build `GrafanaView`: 6 Recharts panels, env/service pickers, 1 m / 5 m window, 14.4× burn line, animations off. _R14.1–R14.5_
- [x] 11.4 Build `ConfigEditor`: Edge controls, WAF rule table with exceptions and event feed, `values.yaml` editor with gutter, YAML validation with line number, diff preview, Commit & Push. _R15.1–R15.6_
- [x] 11.5 Build `WorkbenchTabs` with tab state in the URL (`?tab=`). _R16.2_
- [x] 11.6 Write tests: Terminal history and Tab behavior; Hardcore hides the cheat-sheet; invalid YAML blocks commit; Commit & Push makes the app OutOfSync, then Synced after 3 s. _R22.3_

## 12. Architecture map

- [x] 12.1 Write `layouts.ts` with horizontal and vertical coordinates for every node and edge in R11.1. _R11.1, R11.5_
- [x] 12.2 Build `ArchitectureMap`: health ring plus icon, flow animation scaled to RPS (respects reduced motion), keyboard-focusable nodes with aria labels. _R11.2, R11.3, R11.6, R22.6_
- [x] 12.3 Write `usePanZoom` (drag, pinch, wheel, Fit). Build `NodePopover` with live metrics and tab routing per Appendix E. _R11.4, R11.5_
- [x] 12.4 Write tests: clicking a node opens the mapped tab; health changes when a fault is injected. _R22.3_

## 13. Chaos Sandbox

- [x] 13.1 Build the `/chaos` screen: fault toggle cards with mechanism text and affected nodes and metrics, shared map, Grafana, terminal, and "Reset to healthy". _R21.1–R21.6_
- [x] 13.2 Highlight affected map nodes for active faults. _R21.4_

## 14. Mission framework

- [x] 14.1 Write `MissionRuntime`: start tick, objective streaks (3 ticks), anti-pattern evaluation, hint usage, all-met detection, MTTR. _R16.4–R16.6_
- [x] 14.2 Write `scoring.ts` (`rank()`) and the postmortem builder (timeline, anti-patterns avoided, credits, Markdown export). _R20.2, R20.3, R20.5_
- [x] 14.3 Build `MissionList` (best rank and MTTR), `MissionScreen` (split ≥ 1024 px, tabs below), `Briefing` modal, `ObjectivesPanel` with per-objective HintLadder, and Abandon. _R16.2, R16.3, R16.7, R20.4_
- [x] 14.4 Build the `Checkpoint` modal and the `Postmortem` card. Save bests to `progressStore`. _R20.1–R20.4_
- [x] 14.5 Build a headless replay harness (`runScript(mission, lines)`) shared by tests. _R22.4_
- [x] 14.6 Write tests: rank boundaries; streak logic; abandon records no rank. _R22.3_

## 15. Missions 1–3 (data files)

- [x] 15.1 Write `m1-selfheal-trap.ts`: setup, objectives, anti-patterns, hints, checkpoint, postmortem, solution script. _R17, D§12_
- [x] 15.2 Write `m2-cni-split.ts`. _R18, D§12_
- [x] 15.3 Write `m3-cdn-storm.ts` including Bot management credit. _R19, D§12_
- [x] 15.4 Write `tests/missions.replay.test.ts`: each solution script reaches all objectives with rank S possible; each trap script triggers its anti-pattern. _R22.4_

## 16. First-Principles Lab

- [x] 16.1 Build the Pillar grid with progress, the concept list, and `ConceptCard` (mental model, diagram, What-breaks toggle, quiz, hints, links). _R6.1–R6.7_
- [x] 16.2 Write diagram components for Pillar 1 (8) and concept data `concepts/edge.ts`. _App. A_
- [x] 16.3 Write diagrams and data for Pillar 2 (6): `concepts/k8s.ts`. _App. A_
- [x] 16.4 Write diagrams and data for Pillar 3 (5): `concepts/gitops.ts`. _App. A_
- [x] 16.5 Write diagrams and data for Pillar 4 (4): `concepts/data.ts`. _App. A_
- [x] 16.6 Write diagrams and data for Pillar 5 (4): `concepts/obs.ts`. _App. A_

## 17. Fundamental Drills

- [x] 17.1 Build the Tracer UI: shuffled hop board, packet animation, wrong-hop feedback, two-variant support, summary. Write the 5 scenarios in `drills/tracer.ts`. _R7, App. B_
- [x] 17.2 Build the Blast Radius UI with a mini topology highlight and safer alternative. Write the 10 scenarios in `drills/blast.ts`. _R8, App. C_
- [x] 17.3 Build the Guided Command UI (chips plus typed input, normalized match, real CLI output, field explanation). Write the 8 drills in `drills/commands.ts`. _R9, App. D_
- [x] 17.4 Write tests: tracer rejects a wrong hop without advancing; command drill accepts flag-order variants. _R22.3_

## 18. Polish and verification

- [x] 18.1 Accessibility pass: contrast, focus order, aria on map and tree, reduced motion. _R3.6, R22.6_
- [x] 18.2 Performance pass: bundle size check (≤ 400 KB gzip initial), tick plus render under 16 ms at 4× CPU throttle, narrow selectors. _R22.1, R22.2_
- [x] 18.3 Responsive QA at 360, 768, 1024, and 1440 px. _R3.4_ (layout fixes and jsdom tests for terminal wrapping and map routing; a real-browser pass on the Vercel preview is still open, the sandbox cannot reach it)
- [x] 18.4 Finish the README: content authoring guide and deployment steps. _D§18_
- [x] 18.5 Final gate: `lint`, `typecheck`, `test`, and `build` all pass. _R22.5_

---

# Phase 2

## 19. Simulator extensions

- [x] 19.1 CronJobs, the `platform-jobs` ArgoCD app, and per-kind app sources. _R23.1_
- [x] 19.2 S3 lifecycle and archived history, PVs, cloud volumes, Secrets read at container start, external credential checks. _R23.1_
- [x] 19.3 Per-database Postgres stats, `tsh proxy db`, blocked direct 5432, OpenSearch REST via `kubectl exec curl`. _R23.1_
- [x] 19.4 Obs-VM: Ansible reconcile loop, UFW, Prometheus families and drops, `sampling_baseline`, reported SLO budget. _R23.1_
- [x] 19.5 CLI: CronJobs, Jobs, PVs, Secrets, `create job --from`, PVC/PV delete, PV and Secret patch, lifecycle, `aws ec2` volumes, `tsh ssh`, `psql -h/-p`, `pg_stat_user_indexes`, VACUUM FULL, REINDEX. _R23.1_
- [x] 19.6 Config editor opens ops files and the platform-jobs chart; ArgoCD tree shows CronJobs; Grafana shows the reported budget; map health covers OTLP, SLO tiles, and backup storage. _R23.1_

## 20. Missions 4–7 and drills

- [x] 20.1 Missions 4–7 data files with hints, traps, credits, checkpoints, postmortems, solution scripts. _R23.1_
- [x] 20.2 Replay tests: rank S for every solution (two seeds) and every trap flagged. _R23.2_
- [x] 20.3 5 tracer, 5 blast, and 4 command drills; Lab concepts link to them. _R23.3_
- [x] 20.4 CI gates: lint, typecheck, tests, build, bundle budget, tick budget. _R23.4_

