# ApiRate Manager — Frontend

Minimal React 19 + Vite 8 + Tailwind CSS v4 dashboard for inspecting live rate-limiting behavior across the **PrepPulse AI Gateway** (`/v1/*`) and the **Benchmark Suite** (`/api/benchmark*`).

## Views
- **Gateway:** Switch HS256 JWT personas (`Free`, `Pro`, `Campus`, `No JWT`, or custom), pick an AI endpoint (`Interview Hint`, `Mock Interview`, `Resume Review`), switch active algorithm live, fire real HTTP requests / bursts / boundary attacks, inspect the 6-step Request X-Ray & wire `X-RateLimit-*` headers, and watch live Token Bucket / Sliding Window / Fixed Window gauges.
- **Policies:** Live Admin Policy Matrix (`PUT /v1/admin/policies`) to edit algorithms, `10s` windows, and per-tier limits without restarting the backend.
- **Benchmarks:** Interactive 60-request boundary attack scrubber, offset-decay chart, throughput/memory scaling table, and concurrency race comparison (`GET /api/benchmark/suite` & `POST /api/benchmark`).
- **Simulator & History:** Classic `/api/check` multi-algorithm simulator and searchable gateway request log (click any row to jump back to its X-Ray).

## Local Development

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm run build    # production bundle -> dist/
npm run lint     # ESLint check
```

Set `VITE_API_BASE_URL` if the backend runs on a non-default host (defaults to `http://localhost:5000`).
