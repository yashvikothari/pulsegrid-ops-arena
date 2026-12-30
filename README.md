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

> Status: the app shell, simulation engine, six chaos faults, CLI, workbench (terminal, ArgoCD,
> Grafana, config editor), architecture map, Chaos Sandbox, and mission framework are in place.
> Missions 1–3, Lab concepts, and drills are next. See the spec in
> [`.kiro/specs/pulsegrid-ops-arena/`](.kiro/specs/pulsegrid-ops-arena/).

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

Content lives in typed modules under `src/data/`, using the types in `src/types/content.ts`.
Register new content in `src/data/content.ts`. The test suite checks that every item has all
three hint levels and that all data is synthetic. A detailed guide comes with the first
content modules.
