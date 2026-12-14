// Sliding Window Log (Exact Ground-Truth Baseline).
//
// Stores every accepted request timestamp per client and evicts entries older
// than (timestampMs - windowMs). Guarantees 0 boundary-burst excess (never
// exceeds `limit` in any rolling `windowMs` interval), at the cost of O(limit)
// memory per active client — making it ideal as an accuracy and memory
// benchmark reference against Sliding Window Counter (O(1) space).

export class SlidingWindowLogLimiter {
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

    let state = this.clients.get(clientId);
    if (!state) {
      state = { timestamps: [], head: 0, lastTimestampMs: timestampMs };
      this.clients.set(clientId, state);
    }

    if (timestampMs < state.lastTimestampMs) {
      return {
        allowed: false,
        remaining: 0,
        metric: `${state.timestamps.length - state.head}/${limit} in exact log (stale timestamp)`,
        details: {
          activeLogSize: state.timestamps.length - state.head,
          limit,
          stale: true,
        },
      };
    }
    state.lastTimestampMs = timestampMs;

    const cutoff = timestampMs - windowMs;
    const { timestamps } = state;
    while (state.head < timestamps.length && timestamps[state.head] <= cutoff) {
      state.head += 1;
    }

    // Compact head pointer once half the backing array is stale to bound memory to O(limit).
    if (state.head > 64 && state.head * 2 >= timestamps.length) {
      state.timestamps = timestamps.slice(state.head);
      state.head = 0;
    }

    const activeCount = state.timestamps.length - state.head;
    if (activeCount < limit) {
      state.timestamps.push(timestampMs);
      const updatedCount = activeCount + 1;
      return {
        allowed: true,
        remaining: limit - updatedCount,
        metric: `${updatedCount}/${limit} in exact log`,
        details: {
          activeLogSize: updatedCount,
          limit,
          cutoffMs: cutoff,
          timestamps: state.timestamps.slice(state.head),
        },
      };
    }

    return {
      allowed: false,
      remaining: 0,
      metric: `${activeCount}/${limit} in exact log`,
      details: {
        activeLogSize: activeCount,
        limit,
        cutoffMs: cutoff,
        timestamps: state.timestamps.slice(state.head),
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
