# Benchmarking — ApiRate Manager

How this repo benchmarks its rate-limiting algorithms: what runs, what it
measures, how to run it, how to read the output, and what it does **not**
cover.

> **TL;DR** — Benchmarking is a deterministic, in-process, simulated-clock
> comparison of four limiter implementations fed *identical* synthetic
> request timestamps. It measures (a) **correctness** — how far each
> algorithm overshoots its limit inside any rolling window — and
> (b) **cost** — throughput, per-op latency, and memory footprint at scale.
> It is **not** an HTTP/network load test: no `k6`/`locust`/`wrk`, no
> Express or frontend traffic, no Redis or multi-process setup.

## 1. Where everything lives

| Piece | Location |
| :--- | :--- |
| All benchmark scenarios + CLI | `backend/src/benchmark.js` (single source of truth) |
| Algorithms under test | `backend/src/algorithms/{fixedWindow,slidingWindow,tokenBucket,slidingWindowLog}.js` |
| HTTP surface | `POST /api/benchmark`, `GET /api/benchmark/suite`, `GET/POST /api/v1/benchmarks` in `backend/src/server.js` / `backend/src/gateway.js` |
| Regression tests | `backend/test/benchmark.test.js`, `backend/test/server.test.js`, `backend/test/v1Gateway.test.js` |
| Frontend | `frontend/src/components/BenchmarksView.jsx` calls `GET / POST /api/v1/benchmarks` |

## 2. How to run

```bash
cd backend
npm install

node src/benchmark.js            # human-readable console.table report (6 sections)
node src/benchmark.js --json     # full suite as JSON (same payload as the API below)
npm test                         # node:test — 31 tests, incl. benchmark assertions

# or against a running server (npm start, default :5000):
curl -X POST localhost:5000/api/benchmark \
  -H 'Content-Type: application/json' \
  -d '{"limit":20,"windowSeconds":10,"totalRequests":60}'
curl localhost:5000/api/benchmark/suite
```

There is no CI schedule or benchmark artifact store — runs are manual, and
the CLI/API recompute everything fresh on each invocation.

## 3. Design principles (apply to every scenario)

1. **Simulated clock, not wall clock.** Scenarios build an array of synthetic
   timestamps and call `allowRequest(clientId, timestampMs, limit, windowMs)`
   directly. Time never really passes; `Date.now()`/timers/network are not
   involved, so correctness results are exactly reproducible run-to-run.
2. **Fresh instance per algorithm per scenario.** Each limiter starts with an
   empty `clients` map, so scenarios can't contaminate each other (and the
   `/api/benchmark*` endpoints never disturb live `/api/check` state).
3. **Identical input for every algorithm.** The same timestamp list is replayed
   into all four limiters in lockstep; only `allowed` decisions differ.
4. **Single client** (`merchant_benchmark` / `sweep` / `merchant_1` / `pdf`)
   except the scale scenario, which is explicitly many-client.
5. **Timestamps are sorted ascending** — the limiters also guard against
   out-of-order/stale timestamps, but no benchmark scenario exercises that.

### Algorithms compared

| Implementation | Exported as | In `/api/check`? | Space per client |
| :--- | :--- | :---: | :--- |
| Fixed Window Counter | `fixedWindow` | Yes | O(1) — 2 primitives |
| Sliding Window Counter (weighted prev + curr) | `slidingWindow` | Yes | O(1) — 3 primitives |
| Token Bucket (lazy refill, capacity = limit) | `tokenBucket` | Yes | O(1) — 2 primitives |
| Sliding Window Log (exact, stores every accepted ts) | `slidingWindowLog` | **No — benchmark baseline only** | O(limit) — `limit` primitives |

The log limiter is the ground truth: it can never exceed `limit` in any
rolling window, so every other algorithm's deviation from it is the error
being measured.

## 4. Common metrics — `summarizeTrace` / `computePeakRollingWindow`

For the correctness scenarios, each run records the timestamps that were
**allowed**, then summarises them:

- `allowed` / `blocked` — counts over the whole trace.
- `peakInAnyRollingWindow` — maximum allowed requests inside **any**
  half-open interval `[t, t + windowMs)`, computed in O(n) with a
  two-pointer sweep over the sorted allowed timestamps (`computePeakRollingWindow`).
- `peakWindowSpanMs` — `[start, end]` timestamps of a window achieving that peak.
- `excessOverLimit` — `max(0, peak − limit)`; **the headline correctness metric.**
- `excessPercent` — `excessOverLimit / limit × 100`.

> `allowed` ≠ `peak`. A trace can allow 40 requests in total yet peak at
> only 20 in any window if they are spread over >1 window (see
> `sustained_flood` below). Judge overshoot by `peak`/`excess`, not totals.

## 5. The six scenarios (`runFullBenchmarkSuite`)

`runFullBenchmarkSuite()` in `benchmark.js` runs all of the following with
fixed defaults and returns `{ generatedAt, boundary, offsetSweep,
trafficProfiles, scaleAndMemory, concurrencyRace, pdfCases }`.

### 5.1 Boundary burst — `runBoundaryBenchmark(limit=20, windowSeconds=10, totalRequests=60)`

The primary benchmark (also the only one behind `POST /api/benchmark`).
Half the requests land just before a fixed-window boundary and half just
after it: `9500, 9510, …, 9790` then `10050, 10060, …, 10340` ms.
Also returns a per-request `timeline` (index, timestamp, each algorithm's
decision + `details`) and a total `executionTimeMs` (all 4 limiters
combined, via `performance.now()` — not a per-algorithm timing).

Expected at defaults (verified — see §7): Fixed admits 40/60 (peak 40,
**+100% over limit**), Sliding Counter and Token Bucket admit 21/60
(peak 21, +5% — approximation/refill), Exact Log admits 20/60 (peak 20, +0%).

### 5.2 Offset sweep — `runOffsetSweepBenchmark(limit=20, windowSeconds=10, burstPerSide=30)`

Same double-burst, but the second burst starts at
`windowMs + offsetMs` for `offsetMs ∈ {50, 1000, 2500, 5000, 7500, 9000}`.
Reports `prevWindowWeight = 1 − offsetMs/windowMs` alongside each count.
Purpose: show Fixed Window admitting 40 regardless of offset, while Sliding
Counter rises 21 → 39 as the weight decays 0.99 → 0.10 (and Token Bucket
refills in parallel); Exact Log stays at 20 for every offset.

### 5.3 Traffic profiles — `runTrafficProfilesBenchmark(limit=20, windowSeconds=10)`

Three realistic merchant-shaped traces, each replayed through all four
limiters and summarised with the §4 metrics:

| Profile id | Trace |
| :--- | :--- |
| `boundary_attack` | 60 reqs across the t=10s boundary (identical to §5.1) |
| `idle_spike` | 50 reqs in 500ms at t=20s (`20000 + i×10`) — sudden checkout spike after idle |
| `sustained_flood` | 100 reqs over 15s at 150ms intervals (~6.7 req/s vs a 2 req/s limit) |

Notable semantics: on `sustained_flood`, Token Bucket peaks at 39 in a
rolling window (+95%). That is *by design*, not a bug — a token bucket
enforces a long-run average rate with a burst capacity (= limit), so
initial burst + refill inside one window legitimately exceeds a hard
rolling cap. Compare it against the log baseline with that model in mind.

### 5.4 Scale, throughput & memory — `runScaleAndMemoryBenchmark({clientsCount=2500, requestsPerClient=100, limit=100, windowSeconds=10})`

The only built-in **performance** benchmark: 250,000 ops
(2,500 clients × 100 requests, timestamps `1000 + r×50` ms — all inside one
window, so every algorithm admits all 250k; this measures cost, not
rejection). Per algorithm it reports:

- `opsPerSec` = `totalOps / elapsedMs × 1000`
- `avgLatencyNs` = `elapsedMs × 1_000_000 / totalOps` (mean only — no p50/p99)
- `heapDeltaKB` = `process.memoryUsage().heapUsed` after − before (clamped ≥ 0)
- `approxBytesPerClient` = `heapDeltaBytes / clientsCount`
- `totalStoredPrimitives` = `retainedClients × primitivesPerClient`
  (modelled: 5,000 / 7,500 / 5,000 / 250,000 — the O(1) vs O(limit) contrast)

Methodology details: a 500-op warm-up per algorithm softens JIT effects, and
limiters are retained in an array during the loop so GC can't reclaim them
mid-run. **Caveats:** single timed pass (no repetitions/median), and heap
delta is a single-sample `heapUsed` difference with no forced GC — the
Exact Log's ~9.4 MB delta is consistent across runs, but the O(1) limiters'
deltas swing between 0 and ~2 MB run-to-run. Treat their absolute
`heapDeltaKB`/`approxBytesPerClient` as noise; the *ranking* (Fixed fastest,
Sliding Counter/Token Bucket slowest, Log in between on speed but with a
far larger, consistent heap delta) is stable. See §7.

### 5.5 Concurrency race demo — `runConcurrencyRaceDemo(limit=5, concurrentRequests=12)`

An async, illustrative demo rather than a throughput test. A naive
read → `await` → write counter (`Promise.all` of 12 same-client checks,
simulating an async DB/Redis round-trip between GET and SET) loses updates
and admits all 12 (**+7 overshoot**). The same 12 requests through the
synchronous Sliding Window limiter admit exactly 5 (**0 overshoot**).
Demonstrates why production limiters need atomic/serialized updates
(e.g. Redis `INCR`/`Lua`) — this code path itself is single-threaded JS.

### 5.6 PDF verification cases — `runPdfVerificationCases()`

Correctness traces from the ApiRateManager specification PDF, replayed
request-by-request with `ALLOW`/`BLOCK` per algorithm (no aggregate metrics):

| Key | Limit / window | Arrivals (s) |
| :--- | :--- | :--- |
| `example1_limit3_5s` | 3 / 5s | 0, 1, 2, 3, 6, 7 |
| `example2_boundaryFlaw_limit3_5s` | 3 / 5s | 3, 4, 5, 6 |
| `example2_fullBoundary_limit3_5s` | 3 / 5s | 2, 3, 4, 5, 6 |
| `exercise_limit4_10s` | 4 / 10s | 8, 9, 10, 11, 18, 19 |
| `exercise_extendedBurst_limit4_10s` | 4 / 10s | 8, 9, 10, 11, 11.2, 11.4 |

E.g. in `exercise_extendedBurst`, Fixed Window allows everything, the Exact
Log blocks at 11.2s, and Sliding Counter/Token Bucket block at 11.4s.

## 6. API surface

| Endpoint | Runs | Customisable? |
| :--- | :--- | :--- |
| `POST /api/benchmark` | §5.1 boundary burst only | `limit` (default 20), `windowSeconds`/`windowMs` (10s), `totalRequests` (60, integer 1–10,000; else `400`) |
| `GET /api/benchmark/suite` | Full suite §5.1–§5.6 with fixed defaults | No — defaults are hard-coded in `runFullBenchmarkSuite()` |

Both run on fresh limiter instances and return `{ ok: true, ... }`.
`POST /api/benchmark` returns `{ config, executionTimeMs, summary, timeline }`.

## 7. Verified snapshot (2026-12-13, Node v26.7.0, this machine)

Correctness numbers are deterministic and reproduce exactly; timing/memory
vary — scale figures are ranges across 4 runs.

**Boundary burst (limit 20 / 10s, 60 reqs):**

| Algorithm | Allowed | Blocked | Peak in any window | Excess |
| :--- | ---: | ---: | ---: | ---: |
| Fixed Window | 40 | 20 | 40 | +20 (100%) |
| Sliding Window Counter | 21 | 39 | 21 | +1 (5%) |
| Token Bucket | 21 | 39 | 21 | +1 (5%) |
| Sliding Window Log (exact) | 20 | 40 | 20 | 0 |

**Offset sweep:** Fixed = 40 and Log = 20 at every offset; Sliding/Token
rise 21 → 23 → 26 → 31 → 36 → 39 as offset goes 50ms → 9s
(`prevWindowWeight` 0.99 → 0.10).

**Traffic profiles:** `boundary_attack` = boundary table above;
`idle_spike` = all four admit 20/50 (peak 20, excess 0 — no boundary, no
difference); `sustained_flood` (100 reqs/15s) — Fixed 40 allowed/peak 20,
Sliding 30/20, Token Bucket 49/39 (+95%, burst+refill semantics per §5.3),
Log 40/20.

**Scale (250k ops, 2,500 clients, limit 100):**

| Algorithm | ops/sec | avg ns/op | heap Δ | Stored primitives |
| :--- | ---: | ---: | :---: | ---: |
| Fixed Window | ~3.8–4.7M | 214–266 | noisy (≤1.9 MB) | 5,000 |
| Sliding Window Counter | ~1.3–1.4M | 693–792 | noisy (0–2.2 MB) | 7,500 |
| Token Bucket | ~1.2–1.5M | 676–809 | noisy (0–1.9 MB) | 5,000 |
| Sliding Window Log | ~2.5–2.9M | 342–391 | ~9.1–9.5 MB consistently | 250,000 |

**Concurrency race:** naive async admits 12/12 (+7 over limit 5);
atomic/synchronous admits 5/12 (+0).

## 8. Test coverage (`npm test` — 31 passing)

`backend/test/benchmark.test.js` pins the deterministic behaviour:

- `computePeakRollingWindow`: empty input; half-open `[t, t+windowMs)`
  edge (`5000 − 0 >= 5000` evicts, so peak is 3 not 4).
- Boundary: Fixed `excessOverLimit === 20`, Sliding peak ≤ 21, Log peak === 20.
- Offset sweep: exact offset list; Fixed always 40, Log always 20;
  Sliding admits more at the last offset than the first.
- Traffic profiles: exact profile ids; Log excess 0 on all three;
  `allowed + blocked === totalRequests` for every algorithm;
  `boundary_attack` Fixed excess 20.
- Concurrency: naive overshoot > 0, atomic overshoot === 0.

`backend/test/server.test.js` pins the API: `/api/benchmark` returns
Fixed 40 / Sliding 21 / Token 21 with a 60-entry timeline, and
`/api/benchmark/suite` returns all six suite sections.
**No test asserts timing or memory values** — those would be flaky across
machines; they are reported, not gated.

## 9. What we deliberately do not benchmark

- **HTTP/network path** — Express overhead, serialization, real sockets,
  `429` handling under load. (`/api/check` is the live path; benchmarks
  bypass it.)
- **Frontend** — no rendering/interaction benchmarks.
- **Distributed state** — Redis/shared stores, multi-instance consistency;
  state here is in-memory per process.
- **True parallelism** — JS is single-threaded; §5.5's race is *simulated*
  with an awaited microtask, not worker threads.
- **Latency distribution** — no p95/p99, no repeated trials/medians outside
  the scale scenario's single pass; treat timing numbers as indicative.
- **Out-of-order / stale timestamps, huge windows, clock skew** — limiters
  handle stale timestamps, but no scenario generates them.

## 10. Adding a new scenario

1. Write an exported `runXxxBenchmark(...)` in `backend/src/benchmark.js`
   following the §3 principles (fresh instances, identical replayed input,
   reuse `summarizeTrace` for correctness metrics).
2. Add it to `runFullBenchmarkSuite()` and to `printCliReport()` (console
   section + `--json` comes for free).
3. Add assertions in `backend/test/benchmark.test.js` for its deterministic
   outputs (never for timing/memory), and include it in the `suite` keys
   asserted by `backend/test/server.test.js`.
4. Document it here (§5) with its expected signature results.
