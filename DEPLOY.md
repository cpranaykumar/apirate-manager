# Deploying ApiRate Manager

Everything deploys as **one service**: the Express backend serves the built
React frontend (`frontend/dist`) itself, so the UI and API share one origin.
No separate static-site deploy, no CORS setup, and no `VITE_API_BASE_URL`
needed (the production frontend bundle calls the API on its own origin; in
local dev `npm run dev` on the frontend still talks to
`http://localhost:5000`).

## Local production preview

From the repository root with Node 22.16 or later in the 22.x line and npm on PATH, run these commands in order. Use npm.cmd in Windows PowerShell if script execution is restricted.

```sh
npm --prefix backend ci
npm --prefix frontend ci
npm --prefix backend test
npm --prefix frontend run lint
npm --prefix frontend run build
npm --prefix backend start
```

Open http://localhost:5000 and follow [the demo checklist](SHOWCASE.md). Stop with Ctrl+C. Rebuild after frontend edits. A temporary Node installation used for verification on this machine is under %LOCALAPPDATA%\Temp\apirate-tools\node-v22.16.0-win-x64.

## Existing Railway service

### Direct upload without a GitHub push

The production service is `apirate-manager` in `vivacious-fascination`. The [Railway CLI](https://docs.railway.com/cli/up) uploads local files independently of GitHub. Sign in with `railway login` and verify the account with `railway whoami`. Use a clean build directory containing the root Dockerfile, .dockerignore, both package manifests and lockfiles, backend/src, frontend/src, frontend/public, frontend/index.html and frontend/vite.config.js. From that directory run the following command only when releasing to production.

```sh
railway up --project b6835c19-7dab-415c-a011-ec9a1882d915 --environment 6943348c-f67f-4712-a3ab-2218a126c756 --service b100d71b-1c34-43ac-a62f-2ee5c66f5fb0 --detach
```

Check the returned deployment link for SUCCESS. Verify the public homepage serves the new asset names and run the Free review. Expect 14 attempts, 6 blocked and 8 admitted with one-second retries. A later deploy from GitHub can replace local-only changes. Merge them upstream to keep both sources aligned.

### Deployment checklist

1. Open the service attached to [the public domain](https://apirate-manager-production.up.railway.app/). Record the active deployment and source revision before changing it. Confirm the repository and branch in Railway. A local Git remote alone cannot verify the connected source.
2. Use the repository root as build context and the root Dockerfile. Leave the start command to the image. Use the platform PORT and check /api/health. Keep one replica while quota state lives in memory.
3. For GitHub deployment, merge the reviewed changes into the connected branch and verify the deployment revision. For a linked Railway CLI deployment, verify the project, environment and service with `railway status` before running `railway up` from the repository root.
4. Check [health](https://apirate-manager-production.up.railway.app/api/health), load the homepage in a fresh tab, run the guided replay, and open Benchmarks. If the page or results fail, restore the previous successful deployment and check build and runtime logs.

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
