const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://localhost:5000";

// Check whether the backend is running
export async function checkBackendHealth() {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/health`
    );

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Backend connection failed");
    }

    return data;

  } catch (error) {
    console.error("Backend Error:", error);
    throw error;
  }
}
// Run rate-limiting simulation
export async function runSimulation(config) {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/check`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(config),
      }
    );

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Simulation failed");
    }

    return data;

  } catch (error) {
    console.error("Simulation Error:", error);
    throw error;
  }
}
// Run boundary-burst benchmark
export async function runBenchmark(config) {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/benchmark`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(config),
      }
    );

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Benchmark failed");
    }

    return data;

  } catch (error) {
    console.error("Benchmark Error:", error);
    throw error;
  }
}
// Reset rate-limiting counters
export async function resetCounters(config) {
  try {
    const response = await fetch(
      `${API_BASE_URL}/api/reset`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(config),
      }
    );

    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error(data.error || "Reset failed");
    }

    return data;

  } catch (error) {
    console.error("Reset Error:", error);
    throw error;
  }
}