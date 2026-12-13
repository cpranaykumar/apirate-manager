export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

const CAPTURED_HEADER_NAMES = [
  "x-request-id",
  "x-ratelimit-limit",
  "x-ratelimit-remaining",
  "x-ratelimit-reset",
  "x-ratelimit-reset-after",
  "x-ratelimit-policy",
  "x-ratelimit-algorithm",
  "x-ratelimit-tier",
  "x-ratelimit-client",
  "ratelimit-limit",
  "ratelimit-remaining",
  "ratelimit-reset",
  "retry-after",
];

function extractWireHeaders(headersObj) {
  const collected = {};
  for (const name of CAPTURED_HEADER_NAMES) {
    const val = headersObj.get(name);
    if (val !== null) {
      collected[name] = val;
    }
  }
  return collected;
}

export async function checkBackendHealth() {
  const response = await fetch(`${API_BASE_URL}/api/health`);
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Backend connection failed");
  }
  return data;
}

export async function runSimulation(config) {
  const response = await fetch(`${API_BASE_URL}/api/check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Simulation failed");
  }
  return data;
}

export async function runBenchmark(config) {
  const response = await fetch(`${API_BASE_URL}/api/benchmark`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Benchmark failed");
  }
  return data;
}

export async function fetchBenchmarkSuite() {
  const response = await fetch(`${API_BASE_URL}/api/benchmark/suite`);
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Benchmark suite failed");
  }
  return data;
}

export async function resetCounters(config) {
  const response = await fetch(`${API_BASE_URL}/api/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Reset failed");
  }
  return data;
}

// --- PrepPulse AI v1 Gateway API ---

export async function fetchDemoPersonas() {
  const response = await fetch(`${API_BASE_URL}/v1/auth/personas`);
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to load demo personas");
  }
  return data.personas;
}

export async function mintCustomToken(payload) {
  const response = await fetch(`${API_BASE_URL}/v1/auth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to mint JWT");
  }
  return data;
}

export async function fetchAiPresets() {
  const response = await fetch(`${API_BASE_URL}/v1/ai/presets`);
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to load presets");
  }
  return data.presets;
}

/**
 * Fires a real HTTP request to /v1/ai/*, returning the status code (200/401/429),
 * real client round-trip latency, exposed HTTP rate-limit headers, and JSON body.
 */
export async function sendAiRequest({ endpoint, token, prompt, simTimestampMs }) {
  const headers = { "Content-Type": "application/json" };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  if (simTimestampMs !== undefined && simTimestampMs !== null) {
    headers["X-Sim-Timestamp-Ms"] = String(simTimestampMs);
  }

  const t0 = performance.now();
  const response = await fetch(`${API_BASE_URL}${endpoint}`, {
    method: "POST",
    headers,
    body: JSON.stringify({ prompt }),
  });
  const clientDurationMs = Math.round((performance.now() - t0) * 10) / 10;
  const wireHeaders = extractWireHeaders(response.headers);
  const body = await response.json();

  return {
    id: body.requestId || `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    status: response.status,
    ok: response.ok,
    clientDurationMs,
    wireHeaders,
    body,
    endpoint,
    timestamp: new Date().toLocaleTimeString(),
  };
}

export async function fetchPolicies() {
  const response = await fetch(`${API_BASE_URL}/v1/admin/policies`);
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to load policies");
  }
  return data;
}

export async function updatePolicy(patch) {
  const response = await fetch(`${API_BASE_URL}/v1/admin/policies`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to update policy");
  }
  return data;
}

export async function resetPolicies() {
  const response = await fetch(`${API_BASE_URL}/v1/admin/policies/reset`, {
    method: "POST",
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to reset policies");
  }
  return data;
}

export async function resetGatewayCounters(filter = {}) {
  const response = await fetch(`${API_BASE_URL}/v1/admin/reset`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(filter),
  });
  const data = await response.json();
  if (!response.ok || !data.ok) {
    throw new Error(data.error || "Failed to reset gateway counters");
  }
  return data;
}
