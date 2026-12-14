# ApiRate Manager — Backend

Express REST API implementing four rate-limiting algorithms (**Fixed Window Counter**, **Sliding Window Counter**, **Sliding Window Log**, and **Token Bucket**) behind an LLM Inference API Gateway (`/api/v1/*`) and benchmark suite (`/api/*`).

## Run locally

```bash
cd backend
npm install
npm start                # http://localhost:5000 ($PORT)
npm run dev              # node --watch src/server.js
npm test                 # 36 unit + HTTP tests across 7 suites
node src/benchmark.js    # 5-section CLI benchmark (--json for raw JSON)
```

## LLM Inference Gateway (`/api/v1/*`)

- `GET /api/v1/tiers` — returns pre-seeded keys: `sk-free-tier` (`5/10s`), `sk-pro-tier` (`20/10s`), `sk-ent-tier` (`100/10s`).
- `POST /api/v1/chat/completions` — authenticates `X-API-Key` / `Authorization: Bearer <key>`, enforces `X-Algorithm` (`fixed-window`, `sliding-counter`, `sliding-log`, `token-bucket`), runs all 4 algorithms in parallel, returns mocked `llama-3.3-70b` completion (`200`) or `429` quota error, and emits `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Algorithm`, `X-RateLimit-Tier`, and `Retry-After` (on `429`).
- `POST /api/v1/simulate` — replays batch or `mode: "boundary-seam"` requests across all 4 algorithms simultaneously and returns per-request states plus `peakInWindow` and `leakPercent`.
- `POST /api/v1/reset` — clears state for `{ apiKey }` or all keys.
- `GET / POST /api/v1/benchmarks` — executes the full benchmark suite (`boundary`, `latency`, `memory`, `offsetSweep`, `trafficProfiles`, `concurrencyRace`).

## Classic Endpoints (`/api/*`)

- `GET /api/health`
- `POST /api/check`
- `POST /api/benchmark`
- `GET /api/benchmark/suite`
- `POST /api/reset`

## Environment Variables

- `PORT` (default `5000`)
- `CORS_ORIGIN` (optional comma-separated origins; defaults to permissive with `EXPOSED_GATEWAY_HEADERS` exposed)
