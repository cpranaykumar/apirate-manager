export class TokenBucketLimiter {
  constructor() {
    this.clients = new Map();
  }

  allowRequest(clientId, timestampMs, limit, windowMs) {
    const capacity = limit;
    const refillRatePerMs = limit / windowMs;
    let record = this.clients.get(clientId);

    if (!record) {
      record = {
        tokens: capacity,
        lastRefill: timestampMs
      };
      this.clients.set(clientId, record);
    } else {
      const elapsed = Math.max(0, timestampMs - record.lastRefill);
      record.tokens = Math.min(capacity, record.tokens + elapsed * refillRatePerMs);
      record.lastRefill = timestampMs;
    }

    if (record.tokens >= 1) {
      record.tokens -= 1;
      return {
        allowed: true,
        remaining: Math.floor(record.tokens),
        metric: `${record.tokens.toFixed(2)}/${capacity} tokens`
      };
    }

    return {
      allowed: false,
      remaining: 0,
      metric: `${record.tokens.toFixed(2)}/${capacity} tokens`
    };
  }

  reset() {
    this.clients.clear();
  }
}