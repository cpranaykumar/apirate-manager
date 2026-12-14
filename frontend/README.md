# ApiRate Manager — Frontend

Strictly monochrome (`#000000` / `#0A0A0A` / `#222222` / `#FFFFFF` / `#737373`) React 19 + Vite 8 + Tailwind CSS v4 **LLM Inference API Gateway & Parallel Rate-Limiter Observatory**.

## Views
- **`LIVE OBSERVATORY`:** Pre-seeded API key switcher (`sk-free-tier`, `sk-pro-tier`, `sk-ent-tier`), live `Limit` / `Window` / `Refill Rate` / `Auto-Traffic (0–25 req/s)` sliders, `+1 REQ`, `BURST ×10`, `⚡ BOUNDARY SEAM ATTACK`, `RESET`, continuous 60fps rolling timeline tape, 4 synchronized animated algorithm visualizers, and bottom HTTP header inspector strip.
- **`BENCHMARKS`:** Empirical comparison tables and monochrome Recharts bar charts wired to `GET /api/v1/benchmarks` (`Boundary Seam Burst`, `Execution Latency p50/p99 over 100k ops`, and `Memory Footprint over 10k API keys`).

## Local Setup

```bash
cd frontend
npm install
npm run dev      # http://localhost:5173
npm run build    # production build -> dist/
npm run lint     # ESLint check
```

Set `VITE_API_BASE_URL` if the backend is hosted outside `http://localhost:5000`.
