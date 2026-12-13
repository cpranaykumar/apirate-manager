import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SlidingWindowLimiter } from '../src/algorithms/slidingWindow.js';

describe('SlidingWindowLimiter (weighted previous + current window)', () => {
  it('allows up to the limit, then blocks, within one window', () => {
    const limiter = new SlidingWindowLimiter();
    assert.equal(limiter.allowRequest('c1', 1000, 3, 10_000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 2000, 3, 10_000).allowed, true);
    const third = limiter.allowRequest('c1', 3000, 3, 10_000);
    assert.equal(third.allowed, true);
    assert.equal(third.remaining, 0);
    assert.equal(limiter.allowRequest('c1', 4000, 3, 10_000).allowed, false);
  });

  it('weights the previous window down as the current window progresses', () => {
    const limiter = new SlidingWindowLimiter();
    // 4 requests at the end of window 0 (limit 4 / 10s)
    for (const t of [8000, 9000, 9500, 9900]) limiter.allowRequest('c1', t, 4, 10_000);
    assert.equal(limiter.allowRequest('c1', 9950, 4, 10_000).allowed, false);
    // Exactly 5s into window 1: previous weight 0.5 -> 4*0.5 = 2, so 2 more fit
    assert.equal(limiter.allowRequest('c1', 15000, 4, 10_000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 15000, 4, 10_000).allowed, true);
    assert.equal(limiter.allowRequest('c1', 15000, 4, 10_000).allowed, false);
  });

  it('smooths the boundary burst that doubles up under fixed window', () => {
    const limiter = new SlidingWindowLimiter();
    let allowed = 0;
    for (let i = 0; i < 30; i++) if (limiter.allowRequest('c1', 9500 + i * 10, 20, 10_000).allowed) allowed++;
    for (let i = 0; i < 30; i++) if (limiter.allowRequest('c1', 10050 + i * 10, 20, 10_000).allowed) allowed++;
    assert.equal(allowed, 21); // 20 before the boundary + 1 just after (fixed window allows 40)
  });

  it('forgets both windows after a gap of 2+ windows', () => {
    const limiter = new SlidingWindowLimiter();
    for (let i = 0; i < 4; i++) limiter.allowRequest('c1', i * 1000, 4, 10_000);
    assert.equal(limiter.allowRequest('c1', 35000, 4, 10_000).allowed, true);
  });

  it('keeps clients independent and supports reset() / reset(clientId)', () => {
    const limiter = new SlidingWindowLimiter();
    limiter.allowRequest('a', 0, 1, 10_000);
    assert.equal(limiter.allowRequest('a', 1000, 1, 10_000).allowed, false);
    assert.equal(limiter.allowRequest('b', 1000, 1, 10_000).allowed, true);

    limiter.reset('a');
    assert.equal(limiter.allowRequest('a', 2000, 1, 10_000).allowed, true);
    assert.equal(limiter.allowRequest('b', 2000, 1, 10_000).allowed, false);

    limiter.reset();
    assert.equal(limiter.allowRequest('b', 3000, 1, 10_000).allowed, true);
  });
});
