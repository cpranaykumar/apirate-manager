import { FixedWindowLimiter } from './algorithms/fixedWindow.js';
import { SlidingWindowLimiter } from './algorithms/slidingWindow.js';
import { TokenBucketLimiter } from './algorithms/tokenBucket.js';
import { SlidingWindowLogLimiter } from './algorithms/slidingWindowLog.js';

/**
 * Given sorted timestamps of ALLOWED requests, find the maximum number of
 * requests admitted inside ANY half-open rolling interval [t, t + windowMs).
 */
export function computePeakRollingWindow(allowedTimestamps, windowMs) {
  if (allowedTimestamps.length === 0) {
    return { peakCount: 0, peakStartMs: null, peakEndMs: null };
  }

  let left = 0;
  let peakCount = 0;
  let peakStartMs = allowedTimestamps[0];
  let peakEndMs = allowedTimestamps[0];

  for (let right = 0; right < allowedTimestamps.length; right++) {
    while (allowedTimestamps[right] - allowedTimestamps[left] >= windowMs) {
      left++;
    }
    const count = right - left + 1;
    if (count > peakCount) {
      peakCount = count;
      peakStartMs = allowedTimestamps[left];
      peakEndMs = allowedTimestamps[right];
    }
  }

  return { peakCount, peakStartMs, peakEndMs };
}

function summarizeTrace(allowedTimestamps, totalRequests, limit, windowMs) {
  const allowed = allowedTimestamps.length;
  const blocked = totalRequests - allowed;
  const { peakCount, peakStartMs, peakEndMs } = computePeakRollingWindow(allowedTimestamps, windowMs);
  const excessOverLimit = Math.max(0, peakCount - limit);
  const excessPercent = Number(((excessOverLimit / limit) * 100).toFixed(1));

  return {
    allowed,
    blocked,
    peakInAnyRollingWindow: peakCount,
    peakWindowSpanMs: peakStartMs !== null ? [peakStartMs, peakEndMs] : null,
    excessOverLimit,
    excessPercent,
  };
}

/**
 * Primary boundary-burst benchmark (kept backwards-compatible with POST /api/benchmark).
 * Fires `totalRequests` split across the end of window 0 and start of window 1.
 */
export function runBoundaryBenchmark(limit = 20, windowSeconds = 10, totalRequests = 60) {
  const windowMs = windowSeconds * 1000;
  const fixed = new FixedWindowLimiter();
  const sliding = new SlidingWindowLimiter();
  const token = new TokenBucketLimiter();
  const exactLog = new SlidingWindowLogLimiter();

  const halfRequests = Math.floor(totalRequests / 2);
  const timestamps = [];

  for (let i = 0; i < halfRequests; i++) {
    timestamps.push(windowMs - 500 + i * 10);
  }
  for (let i = 0; i < totalRequests - halfRequests; i++) {
    timestamps.push(windowMs + 50 + i * 10);
  }

  const allowedTs = { fixed: [], sliding: [], token: [], log: [] };
  const timeline = [];

  const t0 = performance.now();
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const fw = fixed.allowRequest('merchant_benchmark', ts, limit, windowMs);
    const sw = sliding.allowRequest('merchant_benchmark', ts, limit, windowMs);
    const tb = token.allowRequest('merchant_benchmark', ts, limit, windowMs);
    const lg = exactLog.allowRequest('merchant_benchmark', ts, limit, windowMs);

    if (fw.allowed) allowedTs.fixed.push(ts);
    if (sw.allowed) allowedTs.sliding.push(ts);
    if (tb.allowed) allowedTs.token.push(ts);
    if (lg.allowed) allowedTs.log.push(ts);

    timeline.push({
      index: i + 1,
      timestampMs: ts,
      fixed: fw.allowed,
      sliding: sw.allowed,
      token: tb.allowed,
      slidingLog: lg.allowed,
      details: {
        fixed: fw.details,
        sliding: sw.details,
        token: tb.details,
      },
    });
  }
  const elapsedMs = Number((performance.now() - t0).toFixed(3));

  return {
    config: { limit, windowSeconds, totalRequests },
    executionTimeMs: elapsedMs,
    summary: {
      fixedWindow: summarizeTrace(allowedTs.fixed, totalRequests, limit, windowMs),
      slidingWindow: summarizeTrace(allowedTs.sliding, totalRequests, limit, windowMs),
      tokenBucket: summarizeTrace(allowedTs.token, totalRequests, limit, windowMs),
      slidingWindowLog: summarizeTrace(allowedTs.log, totalRequests, limit, windowMs),
    },
    timeline,
  };
}

/**
 * Sweeps the post-boundary arrival offset to show how Sliding Window Counter's
 * weight decay (1 - elapsed/windowMs) and Token Bucket refill behave vs Fixed Window.
 */
export function runOffsetSweepBenchmark(limit = 20, windowSeconds = 10, burstPerSide = 30) {
  const windowMs = windowSeconds * 1000;
  const offsetsMs = [50, 1000, 2500, 5000, 7500, 9000];

  return offsetsMs.map((offsetMs) => {
    const fixed = new FixedWindowLimiter();
    const sliding = new SlidingWindowLimiter();
    const token = new TokenBucketLimiter();
    const exactLog = new SlidingWindowLogLimiter();

    const timestamps = [];
    for (let i = 0; i < burstPerSide; i++) {
      timestamps.push(windowMs - 500 + i * 10);
    }
    for (let i = 0; i < burstPerSide; i++) {
      timestamps.push(windowMs + offsetMs + i * 10);
    }

    const counts = { fixed: 0, sliding: 0, token: 0, log: 0 };
    for (const ts of timestamps) {
      if (fixed.allowRequest('sweep', ts, limit, windowMs).allowed) counts.fixed++;
      if (sliding.allowRequest('sweep', ts, limit, windowMs).allowed) counts.sliding++;
      if (token.allowRequest('sweep', ts, limit, windowMs).allowed) counts.token++;
      if (exactLog.allowRequest('sweep', ts, limit, windowMs).allowed) counts.log++;
    }

    return {
      offsetMs,
      prevWindowWeight: Number((1 - offsetMs / windowMs).toFixed(2)),
      totalRequests: timestamps.length,
      fixedAllowed: counts.fixed,
      slidingAllowed: counts.sliding,
      tokenAllowed: counts.token,
      slidingLogAllowed: counts.log,
    };
  });
}

/**
 * Compares algorithms across 3 realistic Razorpay-style merchant traffic profiles.
 */
export function runTrafficProfilesBenchmark(limit = 20, windowSeconds = 10) {
  const windowMs = windowSeconds * 1000;

  const profiles = [
    {
      id: 'boundary_attack',
      name: 'Boundary Double-Burst Attack (60 reqs across t=10s)',
      timestamps: [
        ...Array.from({ length: 30 }, (_, i) => windowMs - 500 + i * 10),
        ...Array.from({ length: 30 }, (_, i) => windowMs + 50 + i * 10),
      ],
    },
    {
      id: 'idle_spike',
      name: 'Idle Merchant Sudden Checkout Spike (50 reqs in 500ms)',
      timestamps: Array.from({ length: 50 }, (_, i) => 20_000 + i * 10),
    },
    {
      id: 'sustained_flood',
      name: 'Sustained Over-Quota Flood (100 reqs over 15s @ 6.7 req/s)',
      timestamps: Array.from({ length: 100 }, (_, i) => i * 150),
    },
  ];

  return profiles.map((profile) => {
    const fixed = new FixedWindowLimiter();
    const sliding = new SlidingWindowLimiter();
    const token = new TokenBucketLimiter();
    const exactLog = new SlidingWindowLogLimiter();

    const allowedTs = { fixed: [], sliding: [], token: [], log: [] };
    for (const ts of profile.timestamps) {
      if (fixed.allowRequest('merchant_1', ts, limit, windowMs).allowed) allowedTs.fixed.push(ts);
      if (sliding.allowRequest('merchant_1', ts, limit, windowMs).allowed) allowedTs.sliding.push(ts);
      if (token.allowRequest('merchant_1', ts, limit, windowMs).allowed) allowedTs.token.push(ts);
      if (exactLog.allowRequest('merchant_1', ts, limit, windowMs).allowed) allowedTs.log.push(ts);
    }

    const total = profile.timestamps.length;
    return {
      id: profile.id,
      name: profile.name,
      totalRequests: total,
      fixedWindow: summarizeTrace(allowedTs.fixed, total, limit, windowMs),
      slidingWindow: summarizeTrace(allowedTs.sliding, total, limit, windowMs),
      tokenBucket: summarizeTrace(allowedTs.token, total, limit, windowMs),
      slidingWindowLog: summarizeTrace(allowedTs.log, total, limit, windowMs),
    };
  });
}

/**
 * Benchmarks throughput (ops/sec), average latency (ns/op), and heap memory
 * footprint across many concurrent clients — highlighting O(1) vs O(limit) space.
 */
export function runScaleAndMemoryBenchmark({
  clientsCount = 2500,
  requestsPerClient = 100,
  limit = 100,
  windowSeconds = 10,
} = {}) {
  const windowMs = windowSeconds * 1000;
  const totalOps = clientsCount * requestsPerClient;

  const factories = [
    { key: 'fixedWindow', label: 'Fixed Window Counter', spaceComplexity: 'O(1)', primitivesPerClient: 2, create: () => new FixedWindowLimiter() },
    { key: 'slidingWindow', label: 'Sliding Window Counter', spaceComplexity: 'O(1)', primitivesPerClient: 3, create: () => new SlidingWindowLimiter() },
    { key: 'tokenBucket', label: 'Token Bucket', spaceComplexity: 'O(1)', primitivesPerClient: 2, create: () => new TokenBucketLimiter() },
    { key: 'slidingWindowLog', label: 'Sliding Window Log (Exact)', spaceComplexity: 'O(limit)', primitivesPerClient: limit, create: () => new SlidingWindowLogLimiter() },
  ];

  // Warm up V8 JIT briefly
  for (const f of factories) {
    const warm = f.create();
    for (let i = 0; i < 500; i++) warm.allowRequest(`w_${i % 10}`, i * 5, limit, windowMs);
  }

  // Keep limiters alive during the loop so GC cannot reclaim prior allocations mid-benchmark.
  const retained = [];

  return factories.map((f) => {
    const limiter = f.create();
    const heapBefore = process.memoryUsage().heapUsed;

    const t0 = performance.now();
    let allowed = 0;
    for (let r = 0; r < requestsPerClient; r++) {
      const ts = 1000 + r * 50;
      for (let c = 0; c < clientsCount; c++) {
        if (limiter.allowRequest(`client_${c}`, ts, limit, windowMs).allowed) {
          allowed++;
        }
      }
    }
    const elapsedMs = performance.now() - t0;
    const heapAfter = process.memoryUsage().heapUsed;
    retained.push(limiter);

    const retainedClients = limiter.clients.size;
    const heapDeltaBytes = Math.max(0, heapAfter - heapBefore);

    return {
      algorithm: f.key,
      label: f.label,
      spaceComplexity: f.spaceComplexity,
      primitivesPerClient: f.primitivesPerClient,
      totalStoredPrimitives: retainedClients * f.primitivesPerClient,
      clientsCount: retainedClients,
      totalOps,
      allowed,
      elapsedMs: Number(elapsedMs.toFixed(2)),
      opsPerSec: Math.round((totalOps / elapsedMs) * 1000),
      avgLatencyNs: Math.round((elapsedMs * 1_000_000) / totalOps),
      heapDeltaKB: Number((heapDeltaBytes / 1024).toFixed(1)),
      approxBytesPerClient: Math.round(heapDeltaBytes / Math.max(1, retainedClients)),
    };
  });
}

/**
 * Demonstrates Interview Q3: async read-modify-write race condition vs serialized/atomic updates
 * when multiple requests arrive for the same client in the exact same millisecond.
 */
export async function runConcurrencyRaceDemo(limit = 5, concurrentRequests = 12) {
  // 1. Naive async store (read -> await microtask -> write) loses updates
  const naiveStore = new Map();
  async function naiveCheck(clientId) {
    const current = naiveStore.get(clientId) ?? 0;
    await Promise.resolve(); // simulates async DB/Redis GET before SET
    if (current < limit) {
      naiveStore.set(clientId, current + 1);
      return true;
    }
    return false;
  }

  const naiveOutcomes = await Promise.all(
    Array.from({ length: concurrentRequests }, () => naiveCheck('merchant_race')),
  );
  const naiveAllowed = naiveOutcomes.filter(Boolean).length;

  // 2. Atomic/serialized limiter (single-threaded in-memory update or Redis Lua/INCR)
  const atomicLimiter = new SlidingWindowLimiter();
  const ts = 10_000;
  const atomicOutcomes = Array.from(
    { length: concurrentRequests },
    () => atomicLimiter.allowRequest('merchant_race', ts, limit, 10_000).allowed,
  );
  const atomicAllowed = atomicOutcomes.filter(Boolean).length;

  return {
    limit,
    concurrentRequests,
    naiveAsyncAllowed: naiveAllowed,
    naiveOvershoot: Math.max(0, naiveAllowed - limit),
    atomicAllowed,
    atomicOvershoot: Math.max(0, atomicAllowed - limit),
  };
}

/**
 * Verifies all sample inputs and exercises from the ApiRateManager specification PDF.
 */
export function runPdfVerificationCases() {
  const trace = (arrivalsSec, limit, windowSec) => {
    const fw = new FixedWindowLimiter();
    const sw = new SlidingWindowLimiter();
    const tb = new TokenBucketLimiter();
    const lg = new SlidingWindowLogLimiter();
    const windowMs = windowSec * 1000;
    return arrivalsSec.map((s) => ({
      tSeconds: s,
      fixedWindow: fw.allowRequest('pdf', s * 1000, limit, windowMs).allowed ? 'ALLOW' : 'BLOCK',
      slidingWindow: sw.allowRequest('pdf', s * 1000, limit, windowMs).allowed ? 'ALLOW' : 'BLOCK',
      tokenBucket: tb.allowRequest('pdf', s * 1000, limit, windowMs).allowed ? 'ALLOW' : 'BLOCK',
      slidingLog: lg.allowRequest('pdf', s * 1000, limit, windowMs).allowed ? 'ALLOW' : 'BLOCK',
    }));
  };

  return {
    example1_limit3_5s: trace([0, 1, 2, 3, 6, 7], 3, 5),
    example2_boundaryFlaw_limit3_5s: trace([3, 4, 5, 6], 3, 5),
    example2_fullBoundary_limit3_5s: trace([2, 3, 4, 5, 6], 3, 5),
    exercise_limit4_10s: trace([8, 9, 10, 11, 18, 19], 4, 10),
    exercise_extendedBurst_limit4_10s: trace([8, 9, 10, 11, 11.2, 11.4], 4, 10),
  };
}

export async function runFullBenchmarkSuite() {
  const boundary = runBoundaryBenchmark(20, 10, 60);
  const offsetSweep = runOffsetSweepBenchmark(20, 10, 30);
  const trafficProfiles = runTrafficProfilesBenchmark(20, 10);
  const scaleAndMemory = runScaleAndMemoryBenchmark({
    clientsCount: 2500,
    requestsPerClient: 100,
    limit: 100,
    windowSeconds: 10,
  });
  const concurrencyRace = await runConcurrencyRaceDemo(5, 12);
  const pdfCases = runPdfVerificationCases();

  return {
    generatedAt: new Date().toISOString(),
    boundary,
    offsetSweep,
    trafficProfiles,
    scaleAndMemory,
    concurrencyRace,
    pdfCases,
  };
}

async function printCliReport() {
  const suite = await runFullBenchmarkSuite();

  console.log('=== 1. PDF SPECIFICATION VERIFICATION ===');
  console.log('\n[Example 2: Boundary Flaw — Limit 3 per 5s, t = [3, 4, 5, 6]]');
  console.table(suite.pdfCases.example2_boundaryFlaw_limit3_5s);

  console.log('\n[PDF Exercise — Limit 4 per 10s, t = [8, 9, 10, 11, 18, 19]]');
  console.table(suite.pdfCases.exercise_limit4_10s);

  console.log('\n[PDF Exercise Extended (where Fixed & Sliding diverge at t=11.4s)]');
  console.table(suite.pdfCases.exercise_extendedBurst_limit4_10s);

  console.log('\n=== 2. PRIMARY BOUNDARY BURST BENCHMARK (60 reqs @ 10s boundary, Limit: 20) ===');
  console.table(suite.boundary.summary);

  console.log('\n=== 3. BOUNDARY OFFSET SWEEP (30 reqs before + 30 reqs at +offsetMs) ===');
  console.table(suite.offsetSweep);

  console.log('\n=== 4. REALISTIC MERCHANT TRAFFIC PROFILES (Limit: 20 / 10s) ===');
  for (const p of suite.trafficProfiles) {
    console.log(`\n> ${p.name} (${p.totalRequests} requests)`);
    console.table({
      fixedWindow: p.fixedWindow,
      slidingWindow: p.slidingWindow,
      tokenBucket: p.tokenBucket,
      slidingWindowLog: p.slidingWindowLog,
    });
  }

  console.log('\n=== 5. THROUGHPUT, LATENCY & MEMORY SCALING (250,000 ops across 2,500 clients, limit=100) ===');
  console.table(suite.scaleAndMemory);

  console.log('\n=== 6. CONCURRENCY RACE SIMULATION (Limit 5, 12 same-ms requests) ===');
  console.table([suite.concurrencyRace]);
}

if (process.argv[1] && process.argv[1].endsWith('benchmark.js')) {
  if (process.argv.includes('--json')) {
    const suite = await runFullBenchmarkSuite();
    console.log(JSON.stringify(suite, null, 2));
  } else {
    await printCliReport();
  }
}
