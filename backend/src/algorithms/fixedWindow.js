export class FixedWindowLimiter {
  constructor() {
    this.clients = new Map();
  }

  allowRequest(clientId, timestampMs, limit, windowMs) {
    const windowKey = Math.floor(timestampMs / windowMs);
    let record = this.clients.get(clientId);

    if (!record || record.windowKey !== windowKey) {
      record = { windowKey, count: 0 };
      this.clients.set(clientId, record);
    }

    if (record.count < limit) {
      record.count += 1;
      return {
        allowed: true,
        remaining: limit - record.count,
        metric: `${record.count}/${limit} in window`
      };
    }

    return {
      allowed: false,
      remaining: 0,
      metric: `${record.count}/${limit} in window`
    };
  }

  reset() {
    this.clients.clear();
  }
}