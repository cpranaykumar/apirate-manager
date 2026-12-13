# ApiRate Manager — Payment Gateway API Throttler

A rate-limiting engine and interactive dashboard comparing **Fixed Window Counter**, **Sliding Window Counter**, and **Token Bucket** throttling algorithms in real time.

## System Architecture
- **Backend (`/backend`):** Node.js & Express REST API implementing three $O(1)$ time and $O(1)$ space per-client rate-limiting strategies.
- **Frontend (`/frontend`):** React (Vite) live simulator for firing traffic and inspecting real-time `200 OK` vs `429 Too Many Requests` decisions.

## Boundary Burst Benchmark
Tested with **60 burst requests** straddling a 10-second window boundary (`limit = 20` requests per 10s):

| Algorithm | Allowed | Blocked | Excess Over Limit | Time / Space (Per Key) |
| :--- | :---: | :---: | :---: | :---: |
| **Fixed Window Counter** | 40 | 20 | +20 (100% spike) | $O(1)$ / $O(1)$ |
| **Sliding Window Counter** | 21 | 39 | +1 (smoothed) | $O(1)$ / $O(1)$ |
| **Token Bucket** | 21 | 39 | +1 (burst-capped) | $O(1)$ / $O(1)$ |

## Local Setup
```bash
# 1. Run Backend & Benchmark
cd backend
npm install
node src/benchmark.js
npm start

# 2. Run Frontend Dashboard
cd frontend
npm install
npm run dev
```