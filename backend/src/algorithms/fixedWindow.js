export class FixedWindowLimiter {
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
    let record = this.clients.get(clientId);

    if (!record || windowKey > record.windowKey) {
      record = { windowKey, count: 0 };
      this.clients.set(clientId, record);
    } else if (windowKey < record.windowKey) {
      // Out-of-order timestamp from an already-superseded window: never overwrite newer state.
      return {
        allowed: false,
        remaining: 0,
        metric: `${record.count}/${limit} in newer window (stale timestamp)`,
        details: {
          windowKey,
          activeWindowKey: record.windowKey,
          count: record.count,
          limit,
          stale: true,
        },
      };
    }

    if (record.count < limit) {
      record.count += 1;
      return {
        allowed: true,
        remaining: limit - record.count,
        metric: `${record.count}/${limit} in window`,
        details: {
          windowKey,
          windowStartMs: windowKey * windowMs,
          windowEndMs: (windowKey + 1) * windowMs,
          count: record.count,
          limit,
        },
      };
    }

    return {
      allowed: false,
      remaining: 0,
      metric: `${record.count}/${limit} in window`,
      details: {
        windowKey,
        windowStartMs: windowKey * windowMs,
        windowEndMs: (windowKey + 1) * windowMs,
        count: record.count,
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