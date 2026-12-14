# Deploying ApiRate Manager

Everything deploys as **one service**: the Express backend serves the built
React frontend (`frontend/dist`) itself, so the UI and API share one origin.
No separate static-site deploy, no CORS setup, and no `VITE_API_BASE_URL`
needed (the production frontend bundle calls the API on its own origin; in
local dev `npm run dev` on the frontend still talks to
`http://localhost:5000`).

> Prerequisite: push the branch to GitHub first.
> State is in-memory — a restart or redeploy resets all limiter state.

## Option A — Render (one Blueprint service)

`render.yaml` at the repo root defines a single web service:

- build: `cd frontend && npm install && npm run build && cd ../backend && npm install --include=dev`
- start: `npm --prefix backend start` (reads the injected `PORT`)

1. [dashboard.render.com](https://dashboard.render.com) → **New → Blueprint**
2. Connect this repo, select your branch, **Apply**
3. When the deploy finishes, open the service URL (looks like
   `https://apirate-manager.onrender.com`) — that's the app, UI and API together

## Option B — Docker anywhere (Railway, Fly.io, Coolify, Cloud Run, VPS…)

The repo-root `Dockerfile` builds the frontend, then runs the backend
(production deps only) serving everything on one port:

```bash
docker build -t apirate-manager .
docker run -p 5000:5000 -e PORT=5000 apirate-manager
# → http://localhost:5000
```

Point your platform of choice at this Dockerfile/repo and set `PORT` if the
platform injects it under a different name (most read `PORT` directly).

## Option C — Two services (only if you want them separate)

Deploy `backend/` as its own web service (start: `npm start`), then the
frontend as a static site with build `npm run build`, publish `dist/`, and
env var `VITE_API_BASE_URL=https://<backend-url>` (baked in at build time —
rebuild the frontend after changing it). Optionally restrict the backend
with `CORS_ORIGIN=https://<frontend-url>` (comma-separated allowed origins).

## Verify a deploy

```bash
curl https://<your-url>/api/health
curl -i -X POST https://<your-url>/api/v1/chat/completions \
  -H "X-API-Key: sk-free-tier" \
  -H "X-Algorithm: sliding-counter" \
  -H "Content-Type: application/json" \
  -d '{"model":"llama-3.3-70b","messages":[{"role":"user","content":"ping"}]}'
```

Expect `200` with `X-RateLimit-*` headers and a `parallel` object covering
all four algorithms. In the browser, the header status should read **ONLINE**.

## Notes & troubleshooting

- **First request slow** — free-tier instances spin down when idle; the
  first hit takes up to a minute. Normal.
- **UI loads but shows OFFLINE** — the API isn't reachable from the page.
  In Option A/B that means the backend crashed — check deploy logs. In
  Option C it usually means a missing/wrong `VITE_API_BASE_URL` (rebuild).
- **Port errors** — don't hardcode `PORT`; the host injects it and
  `backend/src/server.js` reads `process.env.PORT || 5000`.
- **Updating** — push to the branch (auto-deploy) or Manual Deploy. Run
  `cd backend && npm test` first (36 tests).
- **Scaling** — limiter state is per-process memory. Run exactly one
  instance; multi-instance deploys would need shared state (e.g. Redis).
