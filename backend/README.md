# ApiRate Manager — Backend (Teammate 2, branch `feat-backend-api`)

Express REST API exposing all three rate-limiting algorithms:
Fixed Window, **Sliding Window Counter** (weighted previous-window +
current-window), and Token Bucket. Algorithms share the interface

```js
limiter.allowRequest(clientId, timestampMs, limit, windowMs)
// -> { allowed: boolean, remaining: number, metric: string }
limiter.reset() // all clients   limiter.reset(clientId) // one client (sliding window)
```

## Run locally

```bash
cd backend
npm install
npm start          # listens on $PORT, default 5000
npm run dev        # node --watch
npm test           # node:test unit + API tests
```

## API contract (for Teammate 3 / frontend)

Base URL locally: `http://localhost:5000` · live URL: _to be filled in after
deploy (see below)_ — set it as e.g. `VITE_API_URL` in the frontend.

All `/api/check` inputs are optional. Defaults: `limit: 20`,
`windowSeconds: 10` (matches `src/benchmark.js`).

### `GET /api/health`
```json
{ "ok": true, "status": "ok", "service": "apirate-manager-backend",
  "algorithms": ["fixedWindow", "slidingWindow", "tokenBucket"], ... }
```

### `POST /api/check`
Body: `{ clientId?, algorithm?, limit?, windowMs? | windowSeconds?, timestampMs?, count? }`

- `algorithm`: `fixedWindow` | `slidingWindow` | `tokenBucket`
  (aliases `fixed`, `sliding`, `token`, `fixed-window`, … also work),
  or omitted/`"all"` to run **all three** and compare in `results`.
- `clientId`: counter key (aliases `merchantId`, `apiKey`, `userId`), default `"default"`.
- `timestampMs`: simulated clock for boundary demos/tests; omit for real time.
- `count`: simulate N sequential requests (1ms apart) in one call.

Returns `200` even when blocked (`allowed: false`) — this endpoint reports
the decision, it does not itself respond `429`. Example:

```bash
curl -X POST localhost:5000/api/check -H 'Content-Type: application/json' \
  -d '{"clientId":"demo","limit":3,"windowSeconds":60}'
```
```json
{ "ok": true, "allowed": true, "remaining": 2, "metric": "1.00/3 in sliding window",
  "algorithm": "all", "clientId": "demo", "limit": 3, "windowMs": 60000,
  "results": {
    "fixedWindow":   { "allowed": true, "remaining": 2, "metric": "1/3 in window" },
    "slidingWindow": { "allowed": true, "remaining": 2, "metric": "1.00/3 in sliding window" },
    "tokenBucket":   { "allowed": true, "remaining": 2, "metric": "2.00/3 tokens" } } }
```

Invalid input (bad `limit`, unknown `algorithm`, …) → `400 { "ok": false, "error": "..." }`.

### `POST /api/benchmark`
Body: `{ limit?, windowSeconds?/windowMs?, totalRequests? }` (defaults 20 / 10s / 60).
Runs the boundary-burst benchmark on **fresh** instances (does not disturb
`/api/check` state) and returns `{ config, executionTimeMs, summary, timeline }`.
At the defaults: fixed window allows 40/60 (100% over limit across the
boundary), sliding window and token bucket allow 21/60.

### `POST /api/reset`
Body: `{ algorithm?, clientId? }` — omitted fields mean "all algorithms /
all clients". Returns `{ ok: true, reset: [...], clientId, scope }`.

## Deploy (Render or Railway)

The server reads `$PORT` (injected by both platforms) and needs no other
env vars (`CORS_ORIGIN` optionally restricts CORS origins, comma-separated).

**Render:** the repo-root `render.yaml` is a Blueprint — Dashboard →
New → Blueprint → select this repo (branch `feat-backend-api`) → Apply.
Service: root directory `backend`, build `npm install`, start `npm start`.
Then share the generated `https://…onrender.com` URL (test it with
`GET /api/health`) with Teammate 3.

**Railway:** New Project → Deploy from repo → set the service's root
directory to `backend` (there is a `Procfile`: `web: npm start`) → generate
a public domain → share that URL the same way.

> State is in-memory per instance: restarting/redeploying clears counters,
> and multiple instances would not share them. Fine for this demo.
