---
inclusion: always
---

# PulseGrid Ops Arena: Project Rules

These rules are strict. Any change that violates them must be rejected or reworked.

## 1. Architecture

- 100% static single-page application: **React 18 + Vite + TypeScript (strict) + Tailwind CSS**.
- **No backend server, no WebSocket server, no external database, no third-party API calls at runtime.**
- All runtime behavior executes in browser memory:
  - Simulation state lives in **Zustand** stores.
  - The synthetic metrics loop is a single `setInterval` with a **2000 ms** tick, owned by the simulation engine (never one interval per component).
  - The CLI parser and command handlers are pure TypeScript functions running in the browser.
- Persistence: Zustand `persist` middleware to **localStorage**, plus user-triggered **JSON export/import** of progress and settings. Imported JSON must be schema-validated before it touches the store.
- Content (concepts, drills, missions, faults) is **data-driven**, defined as typed TypeScript modules under `src/data/`. Engine code must not hard-code mission-specific logic.
- Responsive on mobile (≥ 360 px wide) and desktop. Touch targets ≥ 44 px. Keyboard accessible.

## 2. Deployment

- Zero-config free deployment on **Vercel** and **Netlify**.
- `vercel.json` must contain an SPA rewrite of all routes to `/index.html`.
- `public/_redirects` must contain `/*    /index.html   200`.
- `npm run build` produces a self-contained `dist/` with no server-side requirements.
- No environment variables are required to build or run.

## 3. Synthetic Data Only

- Brand: **PulseGrid**. No real company, product, customer, or person names in data, UI copy, or examples (generic open-source tool names such as Kubernetes, ArgoCD, Traefik, Prometheus are allowed because they are being taught).
- Domains:
  - Production: `pulsegrid.sim`
  - Staging: `stage.pulsegrid.sim`
  - Dev and ops tools: `dev.pulsegrid.sim` (for example `argocd.dev.pulsegrid.sim`, `grafana.dev.pulsegrid.sim`)
- Private network: `10.50.0.0/21` only (RFC 1918). Subnets must be carved from this range.
- Public IPs: only RFC 5737 documentation ranges `203.0.113.0/24` and `198.51.100.0/24`.
- Services (the only application service names allowed): `pulse-web`, `pulse-api`, `media-worker`, `img-proxy`, `realtime-hub`, `auth-core`, `notify-svc`, `search-idx`, `events-olap`.
- **Zero real secrets.** Any token, password, key, or certificate shown is an obviously fake placeholder (for example `pgs_FAKE_xxxxxxxx`). Never generate strings that match real provider secret formats.

## 4. Pedagogy: First Principles First, Tools Second

- Every concept and every challenge explains **why** a layer exists and how the request flows through it before asking the learner to use a tool.
- Every concept, drill, and mission objective has a **3-tier hint system**:
  1. **Level 1: Gentle Nudge**: points at where to look, gives nothing away.
  2. **Level 2: First-Principles Clue**: explains the underlying mechanism.
  3. **Level 3: Exact Step**: the exact command or action, with an explanation of why it works.
- Hints are revealed progressively. Hint usage is recorded and affects mission scoring.

## 5. Code Conventions

- TypeScript `strict: true`. No `any` in committed code except at validated import boundaries.
- Functional React components and hooks only.
- Simulation logic (metric generation, fault effects, CLI handlers, scoring) is pure and unit-tested with **Vitest**.
- Charts use **Recharts**. Architecture map is hand-authored **SVG** in React (no canvas, no external diagram service).
- No runtime network fetches. All assets are bundled.
