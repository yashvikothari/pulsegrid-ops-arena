# PulseGrid Ops Arena

A DevOps and SRE learning app that runs entirely in your browser. It teaches why each
infrastructure layer exists, drills the reasoning with short exercises, and then drops you
into live, simulated incidents.

- **First-Principles Lab**: concept cards across 5 pillars (edge, Kubernetes, GitOps, data, observability).
- **Fundamental Drills**: Request Flow Tracer, Blast Radius Predictor, Guided Command Logic.
- **War-Room Missions**: a live simulator with an architecture map, CLI, ArgoCD, Grafana, and config editor.
- **Chaos Sandbox**: toggle synthetic faults and watch the system react.

There is no backend. All state lives in browser memory and localStorage, and every name,
IP, and credential is synthetic (`pulsegrid.sim`, `10.50.0.0/21`, RFC 5737 public ranges).
See [`.kiro/steering/project-rules.md`](.kiro/steering/project-rules.md).

All four modes are playable: 27 Lab concepts across 5 pillars, 37 drills, 7 War-Room missions,
and a Chaos Sandbox with 6 faults. The spec lives in
[`.kiro/specs/pulsegrid-ops-arena/`](.kiro/specs/pulsegrid-ops-arena/).

## Local development

Requires Node.js 20 or later.

```bash
npm install
npm run dev        # http://localhost:5173
```

| Script              | What it does                                  |
| ------------------- | --------------------------------------------- |
| `npm run dev`       | Vite dev server                               |
| `npm run build`     | Typecheck, then build static files to `dist/` |
| `npm run preview`   | Serve `dist/` locally                         |
| `npm run typecheck` | `tsc --noEmit`                                |
| `npm run lint`      | ESLint                                        |
| `npm test`          | Vitest unit tests                             |

## Deploy

The build output is static, so no environment variables or server are needed.

- **Vercel**: import the repo. Vite is detected automatically. `vercel.json` rewrites all paths to `index.html` so deep links work.
- **Netlify**: import the repo with build command `npm run build` and publish directory `dist`. `public/_redirects` handles SPA routing.

## Your data

Progress is saved in this browser's localStorage. Use **Settings → Export JSON** to back it
up or move it to another device, and **Import JSON** to restore it. Imports are validated
before anything changes.

## Authoring content

All content is typed TypeScript under `src/data/`, using the types in `src/types/content.ts`.
Everything is registered in `src/data/content.ts` (Lab and drills) or `src/data/missions/index.ts`
(missions). `npm test` then checks it:

- `tests/content.test.ts`: unique ids, all three hint levels, an explanation for every quiz
  option, well-formed diagrams, tracer paths that only use defined hops, real map nodes in
  blast scenarios, and links that point at existing drills and missions.
- `tests/compliance.test.ts`: scans every source file for IPs outside `10.50.0.0/21`,
  `203.0.113.0/24`, and `198.51.100.0/24`, domains outside `*.pulsegrid.sim`, and secret-shaped
  strings without `FAKE`.

### Hints

Every concept, drill, and mission objective has a `HintSet`:

- `l1`: a gentle nudge that says where to look.
- `l2`: the first-principles mechanism.
- `l3`: `{ text, why, command? }`, the exact step and why it works. If you add a `command`, it must
  run in the in-app CLI (see requirements Appendix F). Hardcore Mode hides Level 3.

### Add a Lab concept

Add a `ConceptDef` to the pillar file in `src/data/concepts/` (id `<pillar>.<slug>`). The
`diagram` is a `DiagramSpec`: 2–6 `steps`, optional `links` (one label per arrow), and a `broken`
state that marks `down` steps, `cut` arrows, or changed `sub` labels, plus a one-line `note`.
The same component draws every diagram, top to bottom on phones and left to right on wider screens.

### Add a drill

- **Tracer** (`src/data/drills/tracer.ts`): define `hops`, one or more `variants` (each a path of
  hop ids), at least two `distractors` that are on no path, and `wrongOrderFeedback`.
- **Blast radius** (`src/data/drills/blast.ts`): a setup, an action, a 3–4 option question,
  `affected` map nodes, and a `saferAlternative`.
- **Command** (`src/data/drills/commands.ts`): `accepted` commands (compared after normalization,
  so flag order and `--k=v` vs `--k v` do not matter; `<pod>` is the drill's subject pod and
  `<any>` matches one token), `wrong` commands with explanations, `chips`, and a `world` builder
  (faults, a `setup` function, and warm-up ticks). The output comes from the real CLI handlers.

### Add a mission

Create `src/data/missions/mN-<slug>.ts` exporting a `MissionDef<World, ActionLogEntry>` and add
it to the registry in `src/data/missions/index.ts`. A mission has:

- `faults` and `setup(w)` (mutate the World draft; use `systemCommit` for anything ArgoCD
  manages, or selfHeal will undo it).
- `objectives`: each a `check(w)` plus hints. An objective counts as met after it passes for 3
  ticks in a row.
- `antiPatterns`: `detect(log, w)` over the learner's own actions.
- A 4-option `checkpoint`, `postmortem` text, optional `creditActions`, and a `solutionScript`
  (CLI lines, `tick N`, or `ui:{json action}`).

Besides Deployments and Rollouts, the simulator models CronJobs (the `platform-jobs` chart at
`apps/platform-jobs/prod/values.yaml`), Secrets read at container start, PVs and cloud volumes,
S3 lifecycle rules, per-database Postgres stats behind Teleport tunnels, and the Obs-VM. Obs-VM
files under `ops/` are applied by a simulated Ansible reconcile loop (`tsh ssh obs-vm-01 -- sudo
systemctl start ansible-reconcile` runs it now), not by ArgoCD. Use `systemCommit` in `setup` to
put any of these files in a broken state.

`tests/missions.replay.test.ts` replays every solution script and requires rank S within par, so
a new mission is not done until its script wins cleanly.
