// Sliding Window Counter.
//
// Instead of storing every request timestamp (sliding window log) or
// resetting counts abruptly at fixed boundaries (fixed window), this keeps
// only two counters per client: the previous fixed window's count and the
// current fixed window's count so far. The previous window's contribution
// is weighted by how much of it still overlaps the sliding window:
//
//   weight            = 1 - (ms elapsed in current window / windowMs)
//   effectiveCount    = previousCount * weight + currentCount
//   allowed           = effectiveCount < limit
//
// e.g. 9s into a 10s window, 90% of the previous window has slid out of
// view, so only 10% of its count still counts against the limit. This
// smooths the fixed-window boundary burst (requests cannot double up to
// 2x the limit across a boundary) at O(1) memory per client.

export class SlidingWindowLimiter {
  constructor() {
    this.clients = new Map();
  }

  allowRequest(clientId, timestampMs, limit, windowMs) {
    if (!Number.isFinite(limit) || limit < 1) {
      throw new Error('limit must be a positive number.');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new Error('windowMs must be a positive number.');
    }

    const windowKey = Math.floor(timestampMs / windowMs);
    const elapsedInWindow = timestampMs - windowKey * windowMs;
    let record = this.clients.get(clientId);

    if (!record) {
      record = { windowKey, prevCount: 0, currCount: 0 };
      this.clients.set(clientId, record);
    } else if (windowKey < record.windowKey) {
      // Out-of-order timestamp from an earlier window: keep active counters intact.
      return {
        allowed: false,
        remaining: 0,
        metric: `${record.currCount}/${limit} in newer sliding window (stale timestamp)`,
        details: {
          windowKey,
          activeWindowKey: record.windowKey,
          prevCount: record.prevCount,
          currCount: record.currCount,
          weight: 1,
          effectiveCount: record.currCount,
          limit,
          stale: true,
        },
      };
    } else if (record.windowKey === windowKey - 1) {
      // Moved one window forward: current becomes previous.
      record.prevCount = record.currCount;
      record.currCount = 0;
      record.windowKey = windowKey;
    } else if (record.windowKey < windowKey - 1) {
      // Jumped ahead by 2+ windows: nothing overlaps anymore.
      record.prevCount = 0;
      record.currCount = 0;
      record.windowKey = windowKey;
    }

    const weight = 1 - elapsedInWindow / windowMs;
    const effectiveCount = record.prevCount * weight + record.currCount;

    if (effectiveCount < limit) {
      record.currCount += 1;
      const updatedEffective = effectiveCount + 1;
      return {
        allowed: true,
        remaining: Math.max(0, Math.floor(limit - updatedEffective)),
        metric: `${updatedEffective.toFixed(2)}/${limit} in sliding window`,
        details: {
          windowKey,
          prevCount: record.prevCount,
          currCount: record.currCount,
          weight: Number(weight.toFixed(4)),
          effectiveCount: Number(updatedEffective.toFixed(4)),
          limit,
        },
      };
    }

    return {
      allowed: false,
      remaining: Math.max(0, Math.floor(limit - effectiveCount)),
      metric: `${effectiveCount.toFixed(2)}/${limit} in sliding window`,
      details: {
        windowKey,
        prevCount: record.prevCount,
        currCount: record.currCount,
        weight: Number(weight.toFixed(4)),
        effectiveCount: Number(effectiveCount.toFixed(4)),
        limit,
      },
    };
  }

  reset(clientId) {
    if (clientId === undefined) {
      this.clients.clear();
    } else {
      this.clients.delete(clientId);
    }
  }
}
