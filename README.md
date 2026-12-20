# ApiRate Manager

[Live site](https://apirate-manager-production.up.railway.app/) · [Run and deploy](DEPLOY.md) · [Demo and release notes](SHOWCASE.md) · [Benchmark methodology](BENCHMARKING.md)

**An AI agent reviews eight files. What happens when its API key only allows five calls up front?** Run the code review, watch HTTP 429 responses stop excess calls before GPU dispatch, then compare a fixed retry interval with Retry-After. The gateway makes real decisions against simulated inference workers.

The gateway evaluates each request to `POST /api/v1/chat/completions` with four algorithms using the same timestamp. The selected algorithm determines the HTTP response. The dashboard shows how the other three would have handled the same traffic.

---

## 1. System Architecture

```text
React Observatory (frontend/) ── real HTTP + X-API-Key ──▶ Express Gateway (backend/src/server.js)
                                                               │
   ┌───────────────────────────────────────────────────────────┴───────────────────────────────────┐
   ▼                                                                                               ▼
/api/v1/* LLM Inference Gateway (src/gateway.js)                                        /api/* Benchmark & Legacy API
├─ POST /api/v1/chat/completions (enforces tier + X-Algorithm, runs 4 algos parallel)   ├─ POST /api/check
├─ POST /api/v1/simulate         (4-lane batch & boundary-seam attack runner)           ├─ POST /api/benchmark
├─ GET  /api/v1/benchmarks       (boundary seam, 100k latency p50/p99, 10k-key memory)  ├─ GET  /api/benchmark/suite
├─ POST /api/v1/reset            (clears single-key or all-key limiter state)           └─ POST /api/reset
└─ GET  /api/v1/tiers            (sk-free-tier, sk-pro-tier, sk-ent-tier)
```

### Pre-Seeded API Key Tiers
| API Key | Tier | Default Quota | Refill Rate |
| :--- | :--- | :---: | :---: |
| `sk-free-tier` | `FREE` | `5 req / 10s` | `0.5 tok/s` |
| `sk-pro-tier` | `PRO` | `20 req / 10s` | `2.0 tok/s` |
| `sk-ent-tier` | `ENTERPRISE` | `100 req / 10s` | `10.0 tok/s` |

Every `POST /api/v1/chat/completions` call returns `200 OK` (mocked `llama-3.3-70b` worker completion) or `429 Too Many Requests` with CORS-exposed headers: `X-RateLimit-Limit`, `X-RateLimit-Remaining`, `X-RateLimit-Reset`, `X-RateLimit-Algorithm`, `X-RateLimit-Tier`, and `Retry-After` (on `429`).

---

## 2. Algorithm Complexity & Trade-Offs

| Algorithm | Time / Request | Space / Client | Stored State | Core Behavior |
| :--- | :---: | :---: | :--- | :--- |
| **Fixed Window Counter** | $O(1)$ | $O(1)$ | `2` numbers (`windowKey`, `count`) | Abrupt reset at boundaries; permits up to **2× limit** across seams. |
| **Sliding Window Counter** | $O(1)$ | $O(1)$ | `3` numbers (`windowKey`, `prevCount`, `currCount`) | Weighted `prev × (1 - elapsed/W) + curr` bounds seam spikes at $O(1)$ space. |
| **Sliding Window Log** | $O(N)$ worst / $O(1)$ amort. | $O(N)$ | Up to `limit` timestamps | Exact rolling-window enforcement (`0%` overshoot), linear memory per key. |
| **Token Bucket** | $O(1)$ | $O(1)$ | `2` numbers (`tokens`, `lastRefill`) | Continuous lazy refill at `refillRatePerSec`; burst capped at `limit`. |

---

## 3. Measured Benchmark Results (`cd backend && node src/benchmark.js`)

### Boundary Seam Burst (`60` requests across `10s` reset, `limit = 20 / 10s`)
| Algorithm | Admitted | Blocked | Peak in Any 10s Window | Excess Over SLA |
| :--- | :---: | :---: | :---: | :---: |
| **Fixed Window Counter** | 40 | 20 | **40** (`[9500, 10240]ms`) | **+100%** |
| **Sliding Window Counter** | 21 | 39 | 21 (`[9500, 10050]ms`) | +5% |
| **Sliding Window Log** | 20 | 40 | 20 (`[9500, 9690]ms`) | 0% |
| **Token Bucket** | 21 | 39 | 21 (`[9500, 10050]ms`) | +5% |

### Execution Latency (`100,000` ops across `1,000` API keys)
| Algorithm | Complexity | `p50 (ns)` | `p99 (ns)` | Throughput |
| :--- | :---: | :---: | :---: | :---: |
| **Fixed Window Counter** | $O(1)$ | `256` | `679` | `4,224,176 ops/s` |
| **Sliding Window Counter** | $O(1)$ | `1,186` | `1,516` | `884,474 ops/s` |
| **Sliding Window Log** | $O(N)$ | `436` | `3,655` | `2,131,230 ops/s` |
| **Token Bucket** | $O(1)$ | `1,221` | `1,873` | `894,948 ops/s` |

### Memory Footprint (`10,000` active API keys, `limit = 50`)
| Algorithm | Space | Stored Primitives | Bytes / Client |
| :--- | :---: | :---: | :---: |
| **Fixed Window Counter** | $O(1)$ | `20,000` (`2`/key) | `72 B` |
| **Sliding Window Counter** | $O(1)$ | `30,000` (`3`/key) | `88 B` |
| **Sliding Window Log** | $O(N)$ | `500,000` (`50`/key, `+34,056 KB` heap) | `496 B` |
| **Token Bucket** | $O(1)$ | `20,000` (`2`/key) | `72 B` |

---

## 4. Local Setup

```bash
# 1. Backend, Tests & Benchmarks
cd backend
npm install
npm test                 # 36 unit & HTTP integration tests (7 suites)
node src/benchmark.js    # CLI benchmark report (--json for raw JSON)
npm start                # http://localhost:5000

# 2. Monochrome Frontend Observatory
cd frontend
npm install
npm run dev              # http://localhost:5173
npm run build            # production bundle
npm run lint             # ESLint check
```

The Simulator opens on the **All Algorithms** tab — all four limiters live side-by-side on one page, with per-algorithm verdicts, state, and counts — followed by four tabs that each focus on a single algorithm. Use the sun/moon toggle in the header to switch between dark and light mode; the choice is persisted in `localStorage` and defaults to your OS preference.

## 5. Quick `curl` Test

```bash
curl -i -X POST http://localhost:5000/api/v1/chat/completions \
  -H "X-API-Key: sk-free-tier" \
  -H "X-Algorithm: sliding-counter" \
  -H "Content-Type: application/json" \
  -d '{"model":"llama-3.3-70b","messages":[{"role":"user","content":"ping"}]}'
```
