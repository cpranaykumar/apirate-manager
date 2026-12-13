# ApiRate Manager — PrepPulse AI Rate-Limiting Gateway

An API rate-limiting engine, benchmark suite, and interactive observability dashboard demonstrating **Fixed Window Counter**, **Sliding Window Counter**, and **Token Bucket** algorithms (benchmarked against an exact **Sliding Window Log** reference baseline).

Wrapped in a real-world SaaS scenario — **PrepPulse AI**, an interview-preparation API for students (`free`, `pro`) and universities (`campus`) — where JWT claims identify client tiers, different AI endpoints enforce distinct cost-based quotas, admins tune policies at runtime, and every HTTP response carries standard rate-limit headers plus a 6-step execution trace.

---

## 1. Problem Statement & Why the Naive Approach Fails

Given a stream of incoming requests from a client, an API gateway must decide in real time whether each request is allowed (`200 OK`) or throttled (`429 Too Many Requests`) under a configured limit (e.g., `20 requests / 10 seconds`).

- **Naive Baseline (Fixed Window Counter):** Resets counters abruptly at discrete window boundaries (`floor(t / windowMs)`). A client sending `limit` requests just before a boundary (`t = 9.5s`) and `limit` requests right after (`t = 10.05s`) gets **`2 × limit` requests admitted inside a single rolling 10-second window** (+100% spike).
- **Chosen Solution (Sliding Window Counter & Token Bucket):**
  - **Sliding Window Counter** tracks only two counters (`prevCount`, `currCount`) and weights the previous window by `1 - (elapsedInWindow / windowMs)` to bound rolling bursts at $O(1)$ space.
  - **Token Bucket** computes continuous lazy refills on each request (`tokens + elapsed × refillRate`) with zero background timers, ideal for burst-tolerant endpoints.

---

## 2. Algorithm Comparison, Complexity & Trade-Offs

| Algorithm | Time / Request | Space / Client | Stored State | Key Behavior & Trade-Off |
| :--- | :---: | :---: | :--- | :--- |
| **Fixed Window Counter** | $O(1)$ | $O(1)$ | `2` numbers (`windowKey`, `count`) | Simplest, fastest; suffers up to **2× burst spike** at window resets. |
| **Sliding Window Counter** | $O(1)$ | $O(1)$ | `3` numbers (`windowKey`, `prevCount`, `currCount`) | Smooths boundary bursts (~95%+ accuracy vs exact log) assuming uniform previous-window traffic. |
| **Token Bucket (Lazy Refill)** | $O(1)$ | $O(1)$ | `2` numbers (`tokens`, `lastRefill`) | Allows controlled bursts up to `capacity` plus steady refill; a full bucket + continuous load can admit up to $2 \times \text{limit} - 1$ inside the opening window. |
| **Sliding Window Log** *(benchmark baseline)* | $O(1)$ amortized | $O(\text{limit})$ | Up to `limit` timestamps | Exact rolling-window enforcement (`0%` overshoot), but memory grows linearly with `limit` and active client count. |

---

## 3. System Architecture

```text
React Dashboard (frontend/) ── real HTTP + Bearer JWT ──▶ Express Gateway (backend/src/server.js)
                                                               │
   ┌───────────────────────────────────────────────────────────┴───────────────────────────────────┐
   ▼                                                                                               ▼
/v1/* AI Gateway                                                                        /api/* Classic & Benchmarks
├─ auth/jwt.js (HS256 sign/verify via node:crypto)                                      ├─ POST /api/check
├─ policies/policyStore.js (live endpoint × tier matrix)                                ├─ POST /api/benchmark
├─ middleware/rateLimiter.js (primary + shadow eval, headers, 6-step trace)             ├─ GET  /api/benchmark/suite
└─ routes/aiRoutes.js (interview-hint, mock-interview, resume-review)                   └─ POST /api/reset
```

### Key Features Implemented
- **Zero-Login JWT Tiering (`/v1/auth/personas`, `/v1/auth/token`):** One-click HS256 Bearer tokens (`student-free`, `student-pro`, `campus-lab`) plus a custom JWT minter and `No JWT` (`401`) mode — real HTTP authentication without login/signup boilerplate.
- **Cost-Based Endpoint Policies (`/v1/admin/policies`):** Per-`${sub}:${endpoint}` isolation across 3 endpoints (`10s` default demo windows):
  - `POST /v1/ai/interview-hint` (`tokenBucket`): `free: 5`, `pro: 15`, `campus: 40`
  - `POST /v1/ai/mock-interview` (`slidingWindow`): `free: 3`, `pro: 8`, `campus: 25`
  - `POST /v1/ai/resume-review` (`slidingWindow`): `free: 1`, `pro: 4`, `campus: 12`
- **Standard Wire Rate-Limit Headers (CORS-exposed):** `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Reset-After`, `X-RateLimit-Policy`, `RateLimit-*`, and `Retry-After` on `429`.
- **Shadow Comparison & 6-Step Request X-Ray:** Every gateway request runs the active algorithm for enforcement while evaluating the other two algorithms in shadow mode, returning a 6-step `trace` (`JWT` → `Policy` → `Clock & Key` → `O(1) Math` → `Shadow Diff` → `Headers & Status`).
- **Dual-Mode Clock:** Live `Date.now()` for real-time recovery over `10s` windows, plus optional `X-Sim-Timestamp-Ms` header to trigger deterministic cross-boundary HTTP attacks in under a second.

---

## 4. Benchmark Results

See **[BENCHMARKING.md](./BENCHMARKING.md)** for full methodology, caveats, and all six scenarios. Snapshot from `node src/benchmark.js` (`limit = 20 / 10s`):

### Boundary Double-Burst Attack (`60` requests straddling `t = 10s`)
| Algorithm | Allowed | Blocked | Peak in Any 10s Window | Excess Over Limit |
| :--- | :---: | :---: | :---: | :---: |
| **Fixed Window Counter** | 40 | 20 | **40** (`[9500, 10240]ms`) | **+20 (+100%)** |
| **Sliding Window Counter** | 21 | 39 | 21 (`[9500, 10050]ms`) | +1 (+5%) |
| **Token Bucket** | 21 | 39 | 21 (`[9500, 10050]ms`) | +1 (+5%) |
| **Sliding Window Log (Exact)** | 20 | 40 | 20 (`[9500, 9690]ms`) | 0 (0%) |

### Scale & Memory (`250,000` ops across `2,500` clients, `limit = 100`)
- **O(1) limiters (`Fixed` / `Sliding Counter` / `Token Bucket`):** `5,000`–`7,500` total stored primitives (`~1.3M–4.7M ops/sec`).
- **O(limit) baseline (`Sliding Window Log`):** `250,000` stored primitives (`33×–50×` more state, `~9.1–9.5 MB` heap delta).

### Concurrency Race Simulation (`limit = 5`, `12` same-ms requests)
- **Naive Async Read-Modify-Write:** `12` allowed (`+7` overshoot).
- **Atomic / Serialized Update:** `5` allowed (`0` overshoot).

---

## 5. Local Setup & Running

### Prerequisites
- Node.js `>= 18` and `npm`

### 1. Backend, Benchmarks & Tests
```bash
cd backend
npm install
npm test                 # 45 unit & HTTP integration tests (9 suites)
node src/benchmark.js    # 6-section CLI benchmark report (--json for raw JSON)
npm start                # Starts API server on http://localhost:5000
```

### 2. Frontend Dashboard
```bash
cd frontend
npm install
npm run dev              # Starts Vite dev server on http://localhost:5173
npm run build            # Production build
npm run lint             # ESLint check
```

**Optional Environment Variables:**
- Backend: `PORT` (default `5000`), `CORS_ORIGIN` (comma-separated, defaults to permissive), `JWT_SECRET` (defaults to demo secret).
- Frontend: `VITE_API_BASE_URL` (defaults to `http://localhost:5000`).

---

## 6. Quick `curl` Smoke Test

```bash
# 1. Fetch a demo student JWT
TOKEN=$(curl -s http://localhost:5000/v1/auth/personas | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.personas[0].token)")

# 2. Fire requests against /v1/ai/resume-review (free tier limit: 1 / 10s)
curl -i -X POST http://localhost:5000/v1/ai/resume-review \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"prompt":"Review my backend intern bullet"}'
```

---

## 7. Interview Readiness Notes

1. **Why Fixed Window allows a 2× burst:** At `limit = 20 / 10s`, `20` requests at `t = 9.5s` fall into `windowKey = 0` (`[0, 10s)`), and `20` requests at `t = 10.05s` fall into `windowKey = 1` (`[10s, 20s)`). Both windows independently see `<= 20`, admitting `40` requests within `550ms`.
2. **Token Bucket refill without background timers:** Store `{ tokens, lastRefill }`. On each request at `timestampMs`, lazily compute `elapsed = timestampMs - lastRefill` (clamped so out-of-order timestamps never move `lastRefill` backwards) and set `tokens = min(capacity, tokens + elapsed * (limit / windowMs))` in $O(1)$ time.
3. **Same-millisecond concurrency race:** In an async store (`GET` -> `await` -> `SET`), concurrent requests read the same stale counter and overwrite each other (`12/5` allowed in `benchmark.js`). Prevent it via synchronous single-threaded updates in a single Node process, or atomic `INCR` / Lua scripts in distributed Redis.

---

## 8. Screenshots

> _Add a screenshot of the running dashboard (`Gateway` + `Benchmarks` views) here before final submission, e.g. `![Dashboard](./docs/screenshot-gateway.png)`._
