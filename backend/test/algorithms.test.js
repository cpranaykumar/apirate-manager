import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { FixedWindowLimiter } from '../src/algorithms/fixedWindow.js';
import { TokenBucketLimiter } from '../src/algorithms/tokenBucket.js';
import { SlidingWindowLogLimiter } from '../src/algorithms/slidingWindowLog.js';

describe('FixedWindowLimiter', () => {
  it('matches PDF Example 1 (limit=3, windowMs=5000, t=[0,1000,2000,3000,6000,7000])', () => {
    const limiter = new FixedWindowLimiter();
    const outcomes = [0, 1000, 2000, 3000, 6000, 7000].map(
      (t) => limiter.allowRequest('c1', t, 3, 5000),
    );
    assert.deepEqual(
      outcomes.map((r) => r.allowed),
      [true, true, true, false, true, true],
    );
    assert.deepEqual(
      outcomes.map((r) => r.remaining),
      [2, 1, 0, 0, 2, 1],
    );
  });

  it('exhibits the PDF Example 2 boundary flaw (t=[3000,4000,5000,6000] all allowed)', () => {
    const limiter = new FixedWindowLimiter();
    const outcomes = [3000, 4000, 5000, 6000].map(
      (t) => limiter.allowRequest('c1', t, 3, 5000).allowed,
    );
    assert.deepEqual(outcomes, [true, true, true, true]);
  });

  it('rejects out-of-order stale window timestamps without overwriting newer window state', () => {
    const limiter = new FixedWindowLimiter();
    assert.equal(limiter.allowRequest('c1', 10_000, 2, 5000).allowed, true);

    const stale = limiter.allowRequest('c1', 1000, 2, 5000);
    assert.equal(stale.allowed, false);
    assert.equal(stale.remaining, 0);
    assert.equal(stale.details.stale, true);
    assert.equal(stale.details.activeWindowKey, 2);

    // Newer window (key 2) still has count=1, so 1 more fits and the next blocks
    const secondInNewer = limiter.allowRequest('c1', 11_000, 2, 5000);
    assert.equal(secondInNewer.allowed, true);
    assert.equal(secondInNewer.remaining, 0);
    assert.equal(limiter.allowRequest('c1', 12_000, 2, 5000).allowed, false);
  });

  it('keeps clients independent and supports reset(clientId) and reset()', () => {
    const limiter = new FixedWindowLimiter();
    limiter.allowRequest('a', 0, 1, 5000);
    assert.equal(limiter.allowRequest('a', 1000, 1, 5000).allowed, false);
    assert.equal(limiter.allowRequest('b', 1000, 1, 5000).allowed, true);

    limiter.reset('a');
    assert.equal(limiter.allowRequest('a', 2000, 1, 5000).allowed, true);
    assert.equal(limiter.allowRequest('b', 2000, 1, 5000).allowed, false);

    limiter.reset();
    assert.equal(limiter.allowRequest('b', 3000, 1, 5000).allowed, true);
  });

  it('throws on invalid limit or windowMs', () => {
    const limiter = new FixedWindowLimiter();
    assert.throws(() => limiter.allowRequest('c1', 0, 0, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, -2, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, Number.NaN, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, Number.POSITIVE_INFINITY, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, 0));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, -1000));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, Number.NaN));
  });
});

describe('TokenBucketLimiter', () => {
  it('allows an initial burst up to capacity and blocks when below 1 token', () => {
    const limiter = new TokenBucketLimiter();
    assert.equal(limiter.allowRequest('c1', 0, 3, 3000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 0, 3, 3000).allowed, true);
    const third = limiter.allowRequest('c1', 0, 3, 3000);
    assert.equal(third.allowed, true);
    assert.equal(third.remaining, 0);

    const fourth = limiter.allowRequest('c1', 0, 3, 3000);
    assert.equal(fourth.allowed, false);
    assert.equal(fourth.remaining, 0);

    // 500ms at 1 token/sec -> 0.5 tokens (< 1), still blocked
    assert.equal(limiter.allowRequest('c1', 500, 3, 3000).allowed, false);
  });

  it('lazily refills tokens continuously over elapsed ms capped at capacity', () => {
    const limiter = new TokenBucketLimiter();
    // Drain 3 tokens at t=0 (refill rate = 3 / 3000ms = 1 token / 1000ms)
    for (let i = 0; i < 3; i++) {
      assert.equal(limiter.allowRequest('c1', 0, 3, 3000).allowed, true);
    }
    assert.equal(limiter.allowRequest('c1', 0, 3, 3000).allowed, false);

    // After 1000ms -> 1 token refilled
    assert.equal(limiter.allowRequest('c1', 1000, 3, 3000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 1000, 3, 3000).allowed, false);

    // After a long gap (10_000ms) -> capped at capacity (3), not 10
    assert.equal(limiter.allowRequest('c1', 11_000, 3, 3000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 11_000, 3, 3000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 11_000, 3, 3000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 11_000, 3, 3000).allowed, false);
  });

  it('does not move lastRefill backwards or grant extra tokens on out-of-order timestamps', () => {
    const limiter = new TokenBucketLimiter();
    // Drain all 2 tokens at t=5000 (rate: 2 / 2000ms = 1 token / 1000ms)
    assert.equal(limiter.allowRequest('c1', 5000, 2, 2000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 5000, 2, 2000).allowed, true);

    // Earlier timestamp t=2000 must not rewind lastRefill or grant tokens
    const outOfOrder = limiter.allowRequest('c1', 2000, 2, 2000);
    assert.equal(outOfOrder.allowed, false);
    assert.equal(outOfOrder.details.lastRefill, 5000);

    // At t=5500, elapsed is 500ms from 5000 (0.5 tokens), not 3500ms from 2000
    assert.equal(limiter.allowRequest('c1', 5500, 2, 2000).allowed, false);
    // At t=6000, elapsed is 1000ms from 5000 -> 1 token available
    assert.equal(limiter.allowRequest('c1', 6000, 2, 2000).allowed, true);
  });

  it('keeps clients independent and supports reset(clientId) and reset()', () => {
    const limiter = new TokenBucketLimiter();
    limiter.allowRequest('a', 0, 1, 5000);
    assert.equal(limiter.allowRequest('a', 0, 1, 5000).allowed, false);
    assert.equal(limiter.allowRequest('b', 0, 1, 5000).allowed, true);

    limiter.reset('a');
    assert.equal(limiter.allowRequest('a', 100, 1, 5000).allowed, true);
    assert.equal(limiter.allowRequest('b', 100, 1, 5000).allowed, false);

    limiter.reset();
    assert.equal(limiter.allowRequest('b', 200, 1, 5000).allowed, true);
  });

  it('throws on invalid limit or windowMs', () => {
    const limiter = new TokenBucketLimiter();
    assert.throws(() => limiter.allowRequest('c1', 0, 0, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, -1, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, Number.NaN, 5000));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, 0));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, -500));
    assert.throws(() => limiter.allowRequest('c1', 0, 3, Number.POSITIVE_INFINITY));
  });
});

describe('SlidingWindowLogLimiter', () => {
  it('enforces exact limit across boundary (blocks 4th on t=[3000,4000,5000,6000] limit 3 / 5s)', () => {
    const limiter = new SlidingWindowLogLimiter();
    const outcomes = [3000, 4000, 5000, 6000].map(
      (t) => limiter.allowRequest('c1', t, 3, 5000).allowed,
    );
    assert.deepEqual(outcomes, [true, true, true, false]);
  });

  it('evicts entries once t_j - t_i >= windowMs', () => {
    const limiter = new SlidingWindowLogLimiter();
    for (const t of [1000, 2000, 3000]) {
      assert.equal(limiter.allowRequest('c1', t, 3, 5000).allowed, true);
    }
    // 5999 - 1000 = 4999 < 5000 -> still 3 active entries
    assert.equal(limiter.allowRequest('c1', 5999, 3, 5000).allowed, false);
    // 6000 - 1000 = 5000 >= 5000 -> 1000ms entry evicted
    const allowedAtBoundary = limiter.allowRequest('c1', 6000, 3, 5000);
    assert.equal(allowedAtBoundary.allowed, true);
    assert.equal(allowedAtBoundary.remaining, 0);
  });

  it('rejects stale out-of-order timestamps without corrupting log state', () => {
    const limiter = new SlidingWindowLogLimiter();
    assert.equal(limiter.allowRequest('c1', 5000, 2, 5000).allowed, true);

    const stale = limiter.allowRequest('c1', 4000, 2, 5000);
    assert.equal(stale.allowed, false);
    assert.equal(stale.remaining, 0);
    assert.equal(stale.details.stale, true);

    // Next forward request sees only 1 active entry (from 5000)
    const next = limiter.allowRequest('c1', 6000, 2, 5000);
    assert.equal(next.allowed, true);
    assert.equal(next.remaining, 0);
  });

  it('keeps clients independent and supports reset(clientId) and reset()', () => {
    const limiter = new SlidingWindowLogLimiter();
    limiter.allowRequest('a', 1000, 1, 5000);
    assert.equal(limiter.allowRequest('a', 2000, 1, 5000).allowed, false);
    assert.equal(limiter.allowRequest('b', 2000, 1, 5000).allowed, true);

    limiter.reset('a');
    assert.equal(limiter.allowRequest('a', 2500, 1, 5000).allowed, true);
    assert.equal(limiter.allowRequest('b', 2500, 1, 5000).allowed, false);

    limiter.reset();
    assert.equal(limiter.allowRequest('b', 3000, 1, 5000).allowed, true);
  });
});
