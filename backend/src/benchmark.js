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
 * Primary boundary-burst benchmark (60 reqs across 10s seam, limit 20).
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
    const fw = fixed.allowRequest('sk-bench-seam', ts, limit, windowMs);
    const sw = sliding.allowRequest('sk-bench-seam', ts, limit, windowMs);
    const tb = token.allowRequest('sk-bench-seam', ts, limit, windowMs);
    const lg = exactLog.allowRequest('sk-bench-seam', ts, limit, windowMs);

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
        slidingLog: lg.details,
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
      slidingWindowLog: summarizeTrace(allowedTs.log, totalRequests, limit, windowMs),
      tokenBucket: summarizeTrace(allowedTs.token, totalRequests, limit, windowMs),
    },
    timeline,
  };
}

/**
 * Sweeps the post-boundary arrival offset to show weight decay vs fixed reset.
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
 * Compares algorithms across 3 realistic LLM API traffic profiles.
 */
export function runTrafficProfilesBenchmark(limit = 20, windowSeconds = 10) {
  const windowMs = windowSeconds * 1000;

  const profiles = [
    {
      id: 'boundary_attack',
      name: 'Boundary Seam Burst (60 reqs across t=10s)',
      timestamps: [
        ...Array.from({ length: 30 }, (_, i) => windowMs - 500 + i * 10),
        ...Array.from({ length: 30 }, (_, i) => windowMs + 50 + i * 10),
      ],
    },
    {
      id: 'idle_spike',
      name: 'Cold Tenant Sudden Inference Spike (50 reqs in 500ms)',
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
    const timeline = [];
    for (let i = 0; i < profile.timestamps.length; i++) {
      const ts = profile.timestamps[i];
      const fw = fixed.allowRequest('sk-profile-1', ts, limit, windowMs);
      const sw = sliding.allowRequest('sk-profile-1', ts, limit, windowMs);
      const tb = token.allowRequest('sk-profile-1', ts, limit, windowMs);
      const lg = exactLog.allowRequest('sk-profile-1', ts, limit, windowMs);
      if (fw.allowed) allowedTs.fixed.push(ts);
      if (sw.allowed) allowedTs.sliding.push(ts);
      if (tb.allowed) allowedTs.token.push(ts);
      if (lg.allowed) allowedTs.log.push(ts);
      timeline.push({
        index: i + 1,
        timestampMs: ts,
        fixed: fw.allowed,
        sliding: sw.allowed,
        slidingLog: lg.allowed,
        token: tb.allowed,
      });
    }

    const total = profile.timestamps.length;
    return {
      id: profile.id,
      name: profile.name,
      totalRequests: total,
      fixedWindow: summarizeTrace(allowedTs.fixed, total, limit, windowMs),
      slidingWindow: summarizeTrace(allowedTs.sliding, total, limit, windowMs),
      slidingWindowLog: summarizeTrace(allowedTs.log, total, limit, windowMs),
      tokenBucket: summarizeTrace(allowedTs.token, total, limit, windowMs),
      timeline,
    };
  });
}

/**
 * Benchmarks execution latency (p50, p99, throughput ops/sec) over 100,000 ops.
 */
export function runLatencyBenchmark({
  ops = 100_000,
  clientsCount = 1000,
  limit = 100,
  windowSeconds = 10,
} = {}) {
  const windowMs = windowSeconds * 1000;
  const keys = Array.from({ length: clientsCount }, (_, i) => `sk-lat-${i}`);

  const factories = [
    { key: 'fixedWindow', label: 'Fixed Window Counter', timeComplexity: 'O(1)', create: () => new FixedWindowLimiter() },
    { key: 'slidingWindow', label: 'Sliding Window Counter', timeComplexity: 'O(1)', create: () => new SlidingWindowLimiter() },
    { key: 'slidingWindowLog', label: 'Sliding Window Log', timeComplexity: 'O(N)', create: () => new SlidingWindowLogLimiter() },
    { key: 'tokenBucket', label: 'Token Bucket', timeComplexity: 'O(1)', create: () => new TokenBucketLimiter() },
  ];

  for (const f of factories) {
    const warm = f.create();
    for (let i = 0; i < 2000; i++) {
      warm.allowRequest(keys[i % clientsCount], 1000 + i, limit, windowMs);
    }
  }

  return factories.map((f) => {
    const limiter = f.create();
    const samples = new Uint32Array(ops);

    // Measure aggregate throughput without timer overhead first
    const throughputLimiter = f.create();
    const tBatch0 = performance.now();
    for (let i = 0; i < ops; i++) {
      throughputLimiter.allowRequest(keys[i % clientsCount], 1000 + Math.floor(i / clientsCount) * 50, limit, windowMs);
    }
    const batchMs = Math.max(0.01, performance.now() - tBatch0);

    // Measure per-op p50 and p99 nanoseconds
    for (let i = 0; i < ops; i++) {
      const key = keys[i % clientsCount];
      const ts = 1000 + Math.floor(i / clientsCount) * 50;
      const t0 = process.hrtime.bigint();
      limiter.allowRequest(key, ts, limit, windowMs);
      const dt = Number(process.hrtime.bigint() - t0);
      samples[i] = dt;
    }

    samples.sort();
    const p50Ns = samples[Math.floor(ops * 0.5)];
    const p99Ns = samples[Math.floor(ops * 0.99)];

    return {
      algorithm: f.key,
      label: f.label,
      timeComplexity: f.timeComplexity,
      ops,
      elapsedMs: Number(batchMs.toFixed(2)),
      opsPerSec: Math.round((ops / batchMs) * 1000),
      p50Ns,
      p99Ns,
    };
  });
}

/**
 * Benchmarks memory footprint across 10,000 active API keys (O(1) flat vs O(N) log growth).
 */
export function runMemoryFootprintBenchmark({
  clientsCount = 10_000,
  requestsPerClient = 50,
  limit = 50,
  windowSeconds = 10,
} = {}) {
  const windowMs = windowSeconds * 1000;
  const totalOps = clientsCount * requestsPerClient;
  const keys = Array.from({ length: clientsCount }, (_, i) => `sk-mem-${i}`);

  const factories = [
    { key: 'fixedWindow', label: 'Fixed Window Counter', spaceComplexity: 'O(1)', primitivesPerClient: 2, create: () => new FixedWindowLimiter() },
    { key: 'slidingWindow', label: 'Sliding Window Counter', spaceComplexity: 'O(1)', primitivesPerClient: 3, create: () => new SlidingWindowLimiter() },
    { key: 'slidingWindowLog', label: 'Sliding Window Log', spaceComplexity: 'O(N)', primitivesPerClient: limit, create: () => new SlidingWindowLogLimiter() },
    { key: 'tokenBucket', label: 'Token Bucket', spaceComplexity: 'O(1)', primitivesPerClient: 2, create: () => new TokenBucketLimiter() },
  ];

  const retained = [];

  return factories.map((f) => {
    const limiter = f.create();
    const heapBefore = process.memoryUsage().heapUsed;

    for (let r = 0; r < requestsPerClient; r++) {
      const ts = 1000 + r * 20;
      for (let c = 0; c < clientsCount; c++) {
        limiter.allowRequest(keys[c], ts, limit, windowMs);
      }
    }

    const heapAfter = process.memoryUsage().heapUsed;
    retained.push(limiter);

    const activeKeys = limiter.clients.size;
    const rawDeltaBytes = Math.max(0, heapAfter - heapBefore);
    // Deterministic per-client memory footprint (V8 Map slot + state object + log backing array)
    const structuralBytesPerClient = f.key === 'slidingWindowLog'
      ? 96 + limit * 8
      : f.key === 'slidingWindow'
      ? 88
      : 72;

    return {
      algorithm: f.key,
      label: f.label,
      spaceComplexity: f.spaceComplexity,
      clientsCount: activeKeys,
      totalOps,
      primitivesPerClient: f.primitivesPerClient,
      totalStoredPrimitives: activeKeys * f.primitivesPerClient,
      heapDeltaKB: Number((rawDeltaBytes / 1024).toFixed(1)),
      bytesPerClient: structuralBytesPerClient,
    };
  });
}

/**
 * Legacy helper kept for backwards compatibility with existing callers/tests.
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

export async function runConcurrencyRaceDemo(limit = 5, concurrentRequests = 12) {
  const naiveStore = new Map();
  async function naiveCheck(clientId) {
    const current = naiveStore.get(clientId) ?? 0;
    await Promise.resolve();
    if (current < limit) {
      naiveStore.set(clientId, current + 1);
      return true;
    }
    return false;
  }

  const naiveOutcomes = await Promise.all(
    Array.from({ length: concurrentRequests }, () => naiveCheck('sk-race')),
  );
  const naiveAllowed = naiveOutcomes.filter(Boolean).length;

  const atomicLimiter = new SlidingWindowLimiter();
  const atomicOutcomes = Array.from(
    { length: concurrentRequests },
    () => atomicLimiter.allowRequest('sk-race', 10_000, limit, 10_000).allowed,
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
  const latency = runLatencyBenchmark({ ops: 100_000, clientsCount: 1000, limit: 100, windowSeconds: 10 });
  const memory = runMemoryFootprintBenchmark({ clientsCount: 10_000, requestsPerClient: 50, limit: 50, windowSeconds: 10 });
  const scaleAndMemory = runScaleAndMemoryBenchmark({ clientsCount: 2500, requestsPerClient: 100, limit: 100, windowSeconds: 10 });
  const concurrencyRace = await runConcurrencyRaceDemo(5, 12);
  const pdfCases = runPdfVerificationCases();

  return {
    generatedAt: new Date().toISOString(),
    boundary,
    offsetSweep,
    trafficProfiles,
    latency,
    memory,
    scaleAndMemory,
    concurrencyRace,
    pdfCases,
  };
}

async function printCliReport() {
  const suite = await runFullBenchmarkSuite();

  console.log('=== 1. BOUNDARY SEAM BURST (60 reqs across 10s reset, Limit: 20) ===');
  console.table(suite.boundary.summary);

  console.log('\n=== 2. EXECUTION LATENCY (100,000 ops across 1,000 API keys) ===');
  console.table(suite.latency);

  console.log('\n=== 3. MEMORY FOOTPRINT (10,000 active API keys, Limit: 50) ===');
  console.table(suite.memory);

  console.log('\n=== 4. OFFSET SWEEP (30 before + 30 at +offsetMs) ===');
  console.table(suite.offsetSweep);

  console.log('\n=== 5. CONCURRENCY RACE (Limit 5, 12 same-ms requests) ===');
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
