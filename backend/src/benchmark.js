import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
import { FixedWindowLimiter } from './algorithms/fixedWindow.js';
import { TokenBucketLimiter } from './algorithms/tokenBucket.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const slidingPath = path.join(__dirname, 'algorithms', 'slidingWindow.js');

let SlidingWindowLimiter = null;
if (fs.existsSync(slidingPath)) {
  const mod = await import(pathToFileURL(slidingPath).href);
  SlidingWindowLimiter = mod.SlidingWindowLimiter;
}

export function runBoundaryBenchmark(limit = 20, windowSeconds = 10, totalRequests = 60) {
  const windowMs = windowSeconds * 1000;
  const fixed = new FixedWindowLimiter();
  const token = new TokenBucketLimiter();
  const sliding = SlidingWindowLimiter ? new SlidingWindowLimiter() : null;

  const halfRequests = Math.floor(totalRequests / 2);
  const timestamps = [];

  for (let i = 0; i < halfRequests; i++) {
    timestamps.push(windowMs - 500 + i * 10);
  }
  for (let i = 0; i < totalRequests - halfRequests; i++) {
    timestamps.push(windowMs + 50 + i * 10);
  }

  let fixedAllowed = 0;
  let slidingAllowed = 0;
  let tokenAllowed = 0;
  const timeline = [];

  const t0 = performance.now();
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const fw = fixed.allowRequest('merchant_benchmark', ts, limit, windowMs);
    const tb = token.allowRequest('merchant_benchmark', ts, limit, windowMs);
    const sw = sliding
      ? sliding.allowRequest('merchant_benchmark', ts, limit, windowMs)
      : { allowed: false, metric: 'pending merge' };

    if (fw.allowed) fixedAllowed++;
    if (sw.allowed) slidingAllowed++;
    if (tb.allowed) tokenAllowed++;

    timeline.push({
      index: i + 1,
      timestampMs: ts,
      fixed: fw.allowed,
      sliding: sw.allowed,
      token: tb.allowed
    });
  }
  const elapsedMs = (performance.now() - t0).toFixed(3);

  const fixedExcess = Math.max(0, fixedAllowed - limit);
  const excessPercent = ((fixedExcess / limit) * 100).toFixed(1);

  return {
    config: { limit, windowSeconds, totalRequests },
    executionTimeMs: Number(elapsedMs),
    summary: {
      fixedWindow: {
        allowed: fixedAllowed,
        blocked: totalRequests - fixedAllowed,
        excessOverLimit: fixedExcess,
        excessPercent: Number(excessPercent)
      },
      slidingWindow: sliding
        ? {
            allowed: slidingAllowed,
            blocked: totalRequests - slidingAllowed,
            excessOverLimit: Math.max(0, slidingAllowed - limit)
          }
        : { status: 'waiting for slidingWindow.js merge' },
      tokenBucket: {
        allowed: tokenAllowed,
        blocked: totalRequests - tokenAllowed,
        excessOverLimit: Math.max(0, tokenAllowed - limit)
      }
    },
    timeline
  };
}

function verifyPdfExercise() {
  const fixed = new FixedWindowLimiter();
  const token = new TokenBucketLimiter();
  const sliding = SlidingWindowLimiter ? new SlidingWindowLimiter() : null;
  const arrivals = [8000, 9000, 10000, 11000, 18000, 19000];

  const results = arrivals.map((t) => ({
    tSeconds: t / 1000,
    fixedWindow: fixed.allowRequest('test', t, 4, 10000).allowed ? 'ALLOW' : 'BLOCK',
    slidingWindow: sliding
      ? sliding.allowRequest('test', t, 4, 10000).allowed
        ? 'ALLOW'
        : 'BLOCK'
      : 'PENDING',
    tokenBucket: token.allowRequest('test', t, 4, 10000).allowed ? 'ALLOW' : 'BLOCK'
  }));

  console.log('--- PDF Exercise Verification (Limit: 4 per 10s) ---');
  console.table(results);

  const bench = runBoundaryBenchmark(20, 10, 60);
  console.log('\n--- Boundary Burst Benchmark (60 reqs across 10s boundary, Limit: 20) ---');
  console.log(JSON.stringify(bench.summary, null, 2));
}

if (process.argv[1] && process.argv[1].endsWith('benchmark.js')) {
  verifyPdfExercise();
}