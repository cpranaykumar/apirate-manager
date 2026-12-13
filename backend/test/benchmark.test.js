import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePeakRollingWindow,
  runBoundaryBenchmark,
  runOffsetSweepBenchmark,
  runTrafficProfilesBenchmark,
  runConcurrencyRaceDemo,
} from '../src/benchmark.js';

describe('Benchmark utilities and scenarios', () => {
  it('computePeakRollingWindow handles empty input and half-open [t, t + windowMs) intervals', () => {
    assert.deepEqual(computePeakRollingWindow([], 5000), {
      peakCount: 0,
      peakStartMs: null,
      peakEndMs: null,
    });

    // [0, 1000, 2000, 5000] with windowMs=5000: 5000 - 0 >= 5000 so peak is 3 ([1000..5000])
    assert.deepEqual(computePeakRollingWindow([0, 1000, 2000, 5000], 5000), {
      peakCount: 3,
      peakStartMs: 0,
      peakEndMs: 2000,
    });

    // [0, 1000, 2000, 4999] fits all 4 inside [0, 5000)
    assert.deepEqual(computePeakRollingWindow([0, 1000, 2000, 4999], 5000), {
      peakCount: 4,
      peakStartMs: 0,
      peakEndMs: 4999,
    });
  });

  it('runBoundaryBenchmark(20, 10, 60) shows Fixed Window 2x overshoot vs Sliding Window & Exact Log', () => {
    const result = runBoundaryBenchmark(20, 10, 60);
    assert.deepEqual(result.config, { limit: 20, windowSeconds: 10, totalRequests: 60 });
    assert.equal(result.timeline.length, 60);

    assert.equal(result.summary.fixedWindow.excessOverLimit, 20);
    assert.ok(result.summary.slidingWindow.peakInAnyRollingWindow <= 21);
    assert.equal(result.summary.slidingWindowLog.peakInAnyRollingWindow, 20);
  });

  it('runOffsetSweepBenchmark sweeps post-boundary offsets and reflects prevWindowWeight decay', () => {
    const rows = runOffsetSweepBenchmark(20, 10, 30);
    assert.deepEqual(
      rows.map((r) => r.offsetMs),
      [50, 1000, 2500, 5000, 7500, 9000],
    );

    for (const row of rows) {
      assert.equal(row.totalRequests, 60);
      assert.equal(row.fixedAllowed, 40);
      assert.equal(row.slidingLogAllowed, 20);
      assert.ok(row.slidingAllowed >= 20);
      assert.ok(row.tokenAllowed >= 20);
    }

    // Later offsets have smaller previous-window weights and admit more sliding-counter requests
    assert.ok(rows[rows.length - 1].prevWindowWeight < rows[0].prevWindowWeight);
    assert.ok(rows[rows.length - 1].slidingAllowed > rows[0].slidingAllowed);
  });

  it('runTrafficProfilesBenchmark evaluates all 3 profiles across all 4 limiters', () => {
    const profiles = runTrafficProfilesBenchmark(20, 10);
    assert.deepEqual(
      profiles.map((p) => p.id),
      ['boundary_attack', 'idle_spike', 'sustained_flood'],
    );

    for (const profile of profiles) {
      assert.ok(profile.totalRequests > 0);
      assert.equal(profile.slidingWindowLog.excessOverLimit, 0);
      assert.ok(profile.fixedWindow.allowed + profile.fixedWindow.blocked === profile.totalRequests);
      assert.ok(profile.slidingWindow.allowed + profile.slidingWindow.blocked === profile.totalRequests);
      assert.ok(profile.tokenBucket.allowed + profile.tokenBucket.blocked === profile.totalRequests);
      assert.ok(profile.slidingWindowLog.allowed + profile.slidingWindowLog.blocked === profile.totalRequests);
    }

    assert.equal(profiles[0].fixedWindow.excessOverLimit, 20);
  });

  it('runConcurrencyRaceDemo demonstrates naive async overshoot vs zero atomic overshoot', async () => {
    const demo = await runConcurrencyRaceDemo(5, 12);
    assert.equal(demo.limit, 5);
    assert.equal(demo.concurrentRequests, 12);
    assert.ok(demo.naiveOvershoot > 0);
    assert.equal(demo.atomicOvershoot, 0);
    assert.equal(demo.atomicAllowed, 5);
  });
});
