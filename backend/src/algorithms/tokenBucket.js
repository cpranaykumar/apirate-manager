export class TokenBucketLimiter {
  constructor() {
    this.clients = new Map();
  }

  allowRequest(clientId, timestampMs, limit, windowMs, options = {}) {
    if (!Number.isFinite(limit) || limit < 1) {
      throw new Error('limit must be a positive number.');
    }
    if (!Number.isFinite(windowMs) || windowMs <= 0) {
      throw new Error('windowMs must be a positive number.');
    }

    const capacity = limit;
    const customRate = options?.refillRatePerSec;
    const refillRatePerMs =
      Number.isFinite(customRate) && customRate >= 0
        ? customRate / 1000
        : limit / windowMs;
    let record = this.clients.get(clientId);

    if (!record) {
      record = {
        tokens: capacity,
        lastRefill: timestampMs,
      };
      this.clients.set(clientId, record);
    } else if (timestampMs > record.lastRefill) {
      // Lazy refill: compute elapsed tokens without any background timer.
      // Only move lastRefill forward so out-of-order timestamps never grant free tokens.
      const elapsed = timestampMs - record.lastRefill;
      record.tokens = Math.min(capacity, record.tokens + elapsed * refillRatePerMs);
      record.lastRefill = timestampMs;
    }

    if (record.tokens >= 1) {
      record.tokens -= 1;
      return {
        allowed: true,
        remaining: Math.floor(record.tokens),
        metric: `${record.tokens.toFixed(2)}/${capacity} tokens`,
        details: {
          tokens: Number(record.tokens.toFixed(4)),
          capacity,
          refillRatePerSec: Number((refillRatePerMs * 1000).toFixed(4)),
          lastRefill: record.lastRefill,
        },
      };
    }

    return {
      allowed: false,
      remaining: 0,
      metric: `${record.tokens.toFixed(2)}/${capacity} tokens`,
      details: {
        tokens: Number(record.tokens.toFixed(4)),
        capacity,
        refillRatePerSec: Number((refillRatePerMs * 1000).toFixed(4)),
        lastRefill: record.lastRefill,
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