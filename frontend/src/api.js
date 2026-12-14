// In production the Express backend serves this build, so "" = same origin.
// Override with VITE_API_BASE_URL when the frontend is deployed separately.
export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ??
  (import.meta.env.DEV ? "http://localhost:5000" : "");

const RATE_LIMIT_HEADERS = [
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-algorithm",
  "x-ratelimit-tier",
  "retry-after",
  "x-request-id",
];

function extractRateHeaders(headersObj) {
  const out = {};
  for (const name of RATE_LIMIT_HEADERS) {
    const val = headersObj.get(name);
    if (val !== null) out[name] = val;
  }
  return out;
}

export async function checkHealth() {
  const res = await fetch(`${API_BASE_URL}/api/health`);
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error(data.error || "Health check failed");
  return data;
}

export async function fetchTiers() {
  const res = await fetch(`${API_BASE_URL}/api/v1/tiers`);
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error("Failed to load tiers");
  return data.tiers;
}

export async function sendCompletion({
  apiKey,
  algorithm = "sliding-counter",
  limit,
  windowSeconds,
  refillRatePerSec,
  timestampMs,
  prompt = "Explain token bucket refill math.",
}) {
  const headers = {
    "Content-Type": "application/json",
    "X-API-Key": apiKey,
    "X-Algorithm": algorithm,
  };
  if (timestampMs !== undefined && timestampMs !== null) {
    headers["X-Sim-Timestamp-Ms"] = String(timestampMs);
  }

  const t0 = performance.now();
  const res = await fetch(`${API_BASE_URL}/api/v1/chat/completions`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: "llama-3.3-70b",
      algorithm,
      limit,
      windowSeconds,
      refillRatePerSec,
      messages: [{ role: "user", content: prompt }],
    }),
  });
  const clientLatencyMs = Math.round((performance.now() - t0) * 10) / 10;
  const wireHeaders = extractRateHeaders(res.headers);
  const body = await res.json();

  return {
    status: res.status,
    ok: res.ok,
    clientLatencyMs,
    wireHeaders,
    body,
  };
}

export async function runParallelSimulation({
  apiKey,
  mode = "boundary-seam",
  limit,
  windowSeconds,
  refillRatePerSec,
  count,
  startTimestampMs,
}) {
  const res = await fetch(`${API_BASE_URL}/api/v1/simulate`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-API-Key": apiKey,
    },
    body: JSON.stringify({
      apiKey,
      mode,
      limit,
      windowSeconds,
      refillRatePerSec,
      count,
      startTimestampMs,
    }),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) {
    throw new Error(data.error?.message || "Simulation failed");
  }
  return data;
}

export async function resetGateway(apiKey) {
  const res = await fetch(`${API_BASE_URL}/api/v1/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(apiKey ? { apiKey } : {}),
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error("Reset failed");
  return data;
}

export async function fetchBenchmarks(forceRefresh = false) {
  const res = await fetch(`${API_BASE_URL}/api/v1/benchmarks`, {
    method: forceRefresh ? "POST" : "GET",
  });
  const data = await res.json();
  if (!res.ok || !data.ok) throw new Error("Benchmark fetch failed");
  return data;
}
