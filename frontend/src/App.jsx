import { useState, useEffect } from "react";
import {
  checkBackendHealth,
  runSimulation,
  runBenchmark,
  resetCounters
} from "./api";
import {
  ShieldCheck,
  LayoutDashboard,
  Activity,
  SlidersHorizontal,
  BarChart3,
  History,
  Bell,
  Zap,
  Menu,
} from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";

function App() {
  const [selectedAlgorithm, setSelectedAlgorithm] = useState("all");
  const [activeSection, setActiveSection] = useState("overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
const [clientId, setClientId] = useState("merchant-demo");
const [limit, setLimit] = useState(5);
const [windowSeconds, setWindowSeconds] = useState(10);
const [requestCount, setRequestCount] = useState(10);
const [backendStatus, setBackendStatus] = useState("checking");
const [backendInfo, setBackendInfo] = useState(null); 
const [simulationResult, setSimulationResult] = useState(null);
const [simulationLoading, setSimulationLoading] = useState(false);
const [simulationError, setSimulationError] = useState("");
const [requestHistory, setRequestHistory] = useState([]);
const [benchmarkResult, setBenchmarkResult] = useState(null);
const [benchmarkLoading, setBenchmarkLoading] = useState(false);
const [benchmarkError, setBenchmarkError] = useState("");
const [resetLoading, setResetLoading] = useState(false);

useEffect(() => {
  let active = true;

  checkBackendHealth()
    .then((data) => {
      if (active) {
        setBackendInfo(data);
        setBackendStatus("connected");
      }
    })
    .catch(() => {
      if (active) {
        setBackendStatus("disconnected");
      }
    });

  return () => {
    active = false;
  };
}, []);
async function handleRunSimulation() {
  if (!clientId.trim()) {
    setSimulationError("Please enter a Client ID.");
    return;
  }
  // Validate request limit
if (
  !Number.isInteger(Number(limit)) ||
  Number(limit) < 1 ||
  Number(limit) > 1000000
) {
  setSimulationError(
    "Request limit must be between 1 and 1,000,000."
  );
  return;
}

// Validate time window
if (
  !Number.isFinite(Number(windowSeconds)) ||
  Number(windowSeconds) <= 0
) {
  setSimulationError(
    "Time window must be greater than zero."
  );
  return;
}

// Validate request count
if (
  !Number.isInteger(Number(requestCount)) ||
  Number(requestCount) < 1 ||
  Number(requestCount) > 1000
) {
  setSimulationError(
    "Request count must be between 1 and 1,000."
  );
  return;
}

  const config = {
    clientId: clientId.trim(),
    algorithm: selectedAlgorithm,
    limit: Number(limit),
    windowSeconds: Number(windowSeconds),
    count: Number(requestCount),
  };

  setSimulationLoading(true);
  setSimulationError("");
  setSimulationResult(null);

  try {
    const data = await runSimulation(config);

setSimulationResult(data);

// Extract individual request outcomes
const outcomesByAlgorithm = Object.fromEntries(
  Object.entries(data.results || {}).map(([algorithm, result]) => [
    algorithm,
    Array.isArray(result.outcomes)
      ? result.outcomes
      : [result.allowed],
  ])
);

// Create one history row per request
const batchId = Date.now();

const newHistory = Array.from(
  { length: data.count },
  (_, index) => ({
    id: `${batchId}-${index}`,
    requestNumber: index + 1,
    clientId: data.clientId,

    fixedWindow:
      outcomesByAlgorithm.fixedWindow?.[index] ?? null,

    slidingWindow:
      outcomesByAlgorithm.slidingWindow?.[index] ?? null,

    tokenBucket:
      outcomesByAlgorithm.tokenBucket?.[index] ?? null,

    time: new Date().toLocaleTimeString(),
  })
);

// Keep the latest 100 request records
setRequestHistory((previous) =>
  [...newHistory, ...previous].slice(0, 100)
);
  } catch (error) {
    setSimulationError(error.message || "Simulation failed.");
  } finally {
    setSimulationLoading(false);
  }
}

// Run benchmark comparison
async function handleRunBenchmark() {
  setBenchmarkLoading(true);
  setBenchmarkError("");
  setBenchmarkResult(null);

  try {
    const data = await runBenchmark({
      limit: 20,
      windowSeconds: 10,
      totalRequests: 60,
    });

    setBenchmarkResult(data);

  } catch (error) {
    setBenchmarkError(
      error.message || "Benchmark failed."
    );
  } finally {
    setBenchmarkLoading(false);
  }
}
// Reset counters for the current client
async function handleResetCounters() {
  if (!clientId.trim()) {
    setSimulationError("Please enter a Client ID.");
    return;
  }

  const confirmed = window.confirm(
    `Are you sure you want to reset counters for ${clientId}?`
  );

  if (!confirmed) return;

  setResetLoading(true);
  setSimulationError("");

  try {
    await resetCounters({
      clientId: clientId.trim(),
      algorithm: "all",
    });

    setSimulationResult(null);

    window.alert(
      `Counters successfully reset for ${clientId}!`
    );

  } catch (error) {
    setSimulationError(
      error.message || "Unable to reset counters."
    );
  } finally {
    setResetLoading(false);
  }
}

  const algorithms = [
    {
      name: "Fixed Window",
      description: "Basic request limiting",
      icon: Activity,
      color: "text-violet-400",
      bg: "bg-violet-500/10",
    },
    {
      name: "Sliding Window",
      description: "Dynamic request tracking",
      icon: ShieldCheck,
      color: "text-emerald-400",
      bg: "bg-emerald-500/10",
    },
    {
      name: "Token Bucket",
      description: "Controlled request bursts",
      icon: Zap,
      color: "text-amber-400",
      bg: "bg-amber-500/10",
    },
  ];
  

  const navigation = [
  { name: "Overview", icon: LayoutDashboard, id: "overview" },
  { name: "Simulator", icon: SlidersHorizontal, id: "simulator" },
  { name: "Benchmarks", icon: BarChart3, id: "benchmarks" },
  { name: "Request History", icon: History, id: "history" },
];
// Calculate overview statistics from actual simulation results

const primaryAlgorithmKey =
  simulationResult?.algorithm === "all"
    ? "slidingWindow"
    : simulationResult?.algorithm;

const primaryResult =
  simulationResult?.results?.[primaryAlgorithmKey];

const totalRequestsValue =
  simulationResult?.count ?? "—";

const allowedRequestsValue = primaryResult
  ? primaryResult.allowedCount ?? (primaryResult.allowed ? 1 : 0)
  : "—";

const blockedRequestsValue = primaryResult
  ? primaryResult.blockedCount ?? (primaryResult.allowed ? 0 : 1)
  : "—";

  const statistics = [
  {
    title: "Total Requests",
    icon: Activity,
    value: totalRequestsValue,
    color: "text-violet-400",
  },
  {
    title: "Allowed Requests",
    icon: ShieldCheck,
    value: allowedRequestsValue,
    color: "text-emerald-400",
  },
  {
    title: "Blocked Requests",
    icon: Zap,
    value: blockedRequestsValue,
    color: "text-rose-400",
  },
];
  return (
<div className="min-h-screen w-full scroll-smooth overflow-x-hidden bg-slate-950 text-slate-100">
      <div className="flex min-h-screen w-full">
        {mobileMenuOpen && (
  <button
    type="button"
    aria-label="Close navigation menu"
    onClick={() => setMobileMenuOpen(false)}
    className="fixed inset-0 z-40 bg-black/60 md:hidden"
  />
)}

        {/* SIDEBAR */}
<aside
  className={`fixed inset-y-0 left-0 z-50 flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900 p-5 transition-transform duration-300 md:sticky md:top-0 md:h-screen md:translate-x-0 ${
    mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
  }`}
>
          {/* Logo */}
          <div className="flex min-w-0 items-center gap-3">

            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-violet-600">
              <ShieldCheck size={23} />
            </div>

            <div className="min-w-0">
              <h1 className="m-0! text-base! font-bold leading-6 text-left text-slate-100">
                ApiRateManager
              </h1>

              <p className="mt-1 text-xs text-slate-400">
                API Protection
              </p>
            </div>

          </div>

          {/* Navigation */}
          <div className="mt-10">

            <p className="mb-4 text-xs font-semibold uppercase tracking-wider text-slate-500">
              Workspace
            </p>

            <nav className="space-y-2">

              {navigation.map((item) => {
                const Icon = item.icon;

                return (
                        <a
  key={item.name}
  href={`#${item.id}`}
onClick={() => {
  setActiveSection(item.id);
  setMobileMenuOpen(false);
}}  className={`flex min-w-0 items-center gap-3 rounded-lg px-3 py-3 text-sm transition ${
    activeSection === item.id
      ? "bg-violet-600 text-white"
      : "text-slate-400 hover:bg-slate-800 hover:text-white"
  }`}
>
                    <Icon size={18} className="shrink-0" />

                    <span className="truncate">
                      {item.name}
                    </span>
                  </a>
                );
              })}

            </nav>

          </div>

          {/* Sidebar Bottom Card */}
          <div className="mt-auto rounded-xl border border-slate-700 bg-slate-800/60 p-4">

            <p className="text-sm font-semibold">
              Rate Limiting
            </p>

            <p className="mt-2 text-xs leading-5 text-slate-400">
              Protect your APIs from excessive requests.
            </p>

          </div>

        </aside>

        {/* MAIN CONTENT */}
        <main className="min-w-0 flex-1">

          {/* HEADER */}
          <header className="flex min-w-0 items-center justify-between gap-4 border-b border-slate-800 px-5 py-5 md:px-8">

            <div className="flex min-w-0 items-center gap-3">

<button
  type="button"
  onClick={() => setMobileMenuOpen(true)}
  className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 md:hidden"
  aria-label="Open navigation menu"
>
  <Menu size={22} />
</button>
              <div className="min-w-0">

                <h2 className="text-xl font-bold">
                  Dashboard Overview
                </h2>

                <p className="mt-1 text-sm text-slate-400">
                  Monitor and manage your API traffic
                </p>

              </div>

            </div>

            <button
              type="button"
              aria-label="Notifications"
              className="shrink-0 rounded-lg border border-slate-700 p-2.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <Bell size={19} />
            </button>

          </header>

          {/* DASHBOARD CONTENT */}
          <div
  id="overview"
  className="w-full space-y-8 p-5 md:p-8"
>

            {/* SYSTEM STATUS */}
            {/* SYSTEM STATUS */}
<section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-800 bg-slate-900 p-5">

  <div>
    <h3 className="font-semibold">
      System Status
    </h3>

    <p className="mt-1 text-sm text-slate-400">
      {backendStatus === "connected"
        ? `${backendInfo?.service || "Backend"} is responding successfully.`
        : backendStatus === "disconnected"
        ? "Backend connection failed. Check your server."
        : "Checking backend connection..."}
    </p>
  </div>

  <span
    className={`rounded-full px-3 py-2 text-xs font-medium ${
      backendStatus === "connected"
        ? "bg-emerald-500/10 text-emerald-400"
        : backendStatus === "disconnected"
        ? "bg-rose-500/10 text-rose-400"
        : "bg-amber-500/10 text-amber-400"
    }`}
  >
    {backendStatus === "connected"
      ? "● Connected"
      : backendStatus === "disconnected"
      ? "● Disconnected"
      : "● Checking"}
  </span>

</section>
            {/* STATISTICS */}
            <section className="grid grid-cols-1 gap-5 sm:grid-cols-2 xl:grid-cols-3">

              {statistics.map((stat) => {
                const Icon = stat.icon;

                return (
                  <div
                    key={stat.title}
                    className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-5 transition hover:border-slate-700"
                  >

                    <div className="flex items-center justify-between gap-3">

                      <p className="text-sm text-slate-400">
                        {stat.title}
                      </p>

                      <Icon
                        className={stat.color}
                        size={21}
                      />

                    </div>

                    <h3 className="mt-5 text-3xl font-bold">
                      {stat.value}
                    </h3>

                    <p className="mt-2 text-xs text-slate-500">
                      No simulation data yet
                    </p>

                  </div>
                );
              })}

            </section>


{/* REQUEST SIMULATOR */}
<section
  id="simulator"
  className="rounded-xl border border-slate-800 bg-slate-900 p-6"
>
  <div className="mb-6">
    <h2 className="text-lg font-bold">
      Request Simulator
    </h2>
    <p className="mt-1 text-sm text-slate-400">
      Configure your API rate-limiting simulation
    </p>
  </div>

  <div className="grid grid-cols-1 gap-5 md:grid-cols-2">

    {/* Algorithm Selection */}
    <div>
      <label className="mb-2 block text-sm font-medium text-slate-300">
        Select Algorithm
      </label>

      <select
        value={selectedAlgorithm}
        onChange={(e) => setSelectedAlgorithm(e.target.value)}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-white outline-none focus:border-violet-500"
      >
        <option value="all">All Algorithms</option>
        <option value="fixedWindow">Fixed Window</option>
        <option value="slidingWindow">Sliding Window</option>
        <option value="tokenBucket">Token Bucket</option>
      </select>
    </div>

    {/* Client ID */}
    <div>
      <label className="mb-2 block text-sm font-medium text-slate-300">
        Client ID
      </label>

      <input
        type="text"
        value={clientId}
        onChange={(e) => setClientId(e.target.value)}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-white outline-none focus:border-violet-500"
        placeholder="Enter client ID"
      />
    </div>

    {/* Request Limit */}
    <div>
      <label className="mb-2 block text-sm font-medium text-slate-300">
        Request Limit
      </label>

      <input
        type="number"
        min="1"
        value={limit}
        onChange={(e) => setLimit(Number(e.target.value))}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-white outline-none focus:border-violet-500"
      />
    </div>

    {/* Time Window */}
    <div>
      <label className="mb-2 block text-sm font-medium text-slate-300">
        Time Window (seconds)
      </label>

      <input
        type="number"
        min="1"
        value={windowSeconds}
        onChange={(e) => setWindowSeconds(Number(e.target.value))}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-white outline-none focus:border-violet-500"
      />
    </div>

    {/* Number of Requests */}
    <div>
      <label className="mb-2 block text-sm font-medium text-slate-300">
        Number of Requests
      </label>

      <input
        type="number"
        min="1"
        value={requestCount}
        onChange={(e) => setRequestCount(Number(e.target.value))}
        className="w-full rounded-lg border border-slate-700 bg-slate-800 p-3 text-white outline-none focus:border-violet-500"
      />
    </div>

  </div>

  {/* Configuration Preview */}
  <div className="mt-6 rounded-lg border border-slate-700 bg-slate-800/60 p-4">
    <p className="text-sm font-semibold text-slate-200">
      Simulation Configuration
    </p>

    <p className="mt-2 text-sm text-slate-400">
      Algorithm: {selectedAlgorithm}
    </p>

    <p className="mt-1 text-sm text-slate-400">
      Client: {clientId || "Not specified"}
    </p>

    <p className="mt-1 text-sm text-slate-400">
      Limit: {limit} requests / {windowSeconds} seconds
    </p>

    <p className="mt-1 text-sm text-slate-400">
      Requests to generate: {requestCount}
    </p>
  </div>

  <div className="mt-5 flex flex-wrap gap-3">

  <button
    type="button"
    onClick={handleRunSimulation}
    disabled={simulationLoading || resetLoading}
    className="rounded-lg bg-violet-600 px-6 py-3 text-sm font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
  >
    {simulationLoading ? "Running..." : "Run Simulation"}
  </button>

  <button
    type="button"
    onClick={handleResetCounters}
    disabled={resetLoading || simulationLoading || !clientId.trim()}
    className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-6 py-3 text-sm font-semibold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
  >
    {resetLoading ? "Resetting..." : "Reset Counters"}
  </button>

</div>

  {/* SIMULATION ERROR */}
  {simulationError && (
    <div className="mt-4 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-400">
      {simulationError}
    </div>
  )}

  {/* SIMULATION RESULTS */}
  {simulationResult && (
    <div className="mt-6 rounded-xl border border-slate-700 bg-slate-800/50 p-5">

      <h3 className="mb-4 text-lg font-bold">
        Simulation Results
      </h3>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">

        {Object.entries(simulationResult.results || {}).map(
          ([algorithm, result]) => {

            const allowed =
              result.allowedCount ?? (result.allowed ? 1 : 0);

            const blocked =
              result.blockedCount ?? (result.allowed ? 0 : 1);

            return (
              <div
                key={algorithm}
                className="rounded-lg border border-slate-700 bg-slate-900 p-4"
              >
                <h4 className="font-semibold">
                  {algorithm}
                </h4>

                <p className="mt-3 text-sm text-emerald-400">
                  Allowed: {allowed}
                </p>

                <p className="mt-2 text-sm text-rose-400">
                  Blocked: {blocked}
                </p>
              </div>
            );
          }
        )}

      </div>
    </div>
  )}

</section>


{/* REQUEST HISTORY */}
<section
  id="history"
  className="rounded-xl border border-slate-800 bg-slate-900 p-6"
>
  <div className="mb-5">
    <h2 className="text-lg font-bold">
      Request History
    </h2>

    <p className="mt-1 text-sm text-slate-400">
      Individual request decisions from your simulations
    </p>
  </div>

  <div className="overflow-x-auto">

    <table className="w-full min-w-187.5 text-left text-sm">

      <thead>
        <tr className="border-b border-slate-700 text-slate-400">
          <th className="px-4 py-3">Request</th>
          <th className="px-4 py-3">Client ID</th>
          <th className="px-4 py-3">Fixed Window</th>
          <th className="px-4 py-3">Sliding Window</th>
          <th className="px-4 py-3">Token Bucket</th>
          <th className="px-4 py-3">Time</th>
        </tr>
      </thead>

      <tbody>

        {requestHistory.length === 0 ? (

          <tr>
            <td
              colSpan="6"
              className="px-4 py-10 text-center text-slate-500"
            >
              No request history available. Run a simulation first.
            </td>
          </tr>

        ) : (

          requestHistory.map((record) => {

            const renderStatus = (status) => {

              if (status === null) {
                return (
                  <span className="text-slate-500">N/A</span>
                );
              }

              return (
                <span
                  className={`rounded-full px-2.5 py-1 text-xs font-medium ${
                    status
                      ? "bg-emerald-500/10 text-emerald-400"
                      : "bg-rose-500/10 text-rose-400"
                  }`}
                >
                  {status ? "Allowed" : "Blocked"}
                </span>
              );
            };

            return (
              <tr
                key={record.id}
                className="border-b border-slate-800 hover:bg-slate-800/50"
              >
                <td className="px-4 py-4 font-medium">
                  #{record.requestNumber}
                </td>

                <td className="px-4 py-4 text-slate-300">
                  {record.clientId}
                </td>

                <td className="px-4 py-4">
                  {renderStatus(record.fixedWindow)}
                </td>

                <td className="px-4 py-4">
                  {renderStatus(record.slidingWindow)}
                </td>

                <td className="px-4 py-4">
                  {renderStatus(record.tokenBucket)}
                </td>

                <td className="px-4 py-4 text-slate-400">
                  {record.time}
                </td>
              </tr>
            );
          })

        )}

      </tbody>

    </table>

  </div>

  <div className="mt-4 text-xs text-slate-500">
    Showing latest {requestHistory.length} request records.
  </div>

</section>


            {/* ALGORITHMS */}
            <section>

              <div className="mb-5">

                <h2 className="text-lg font-bold">
                  Rate Limiting Algorithms
                </h2>

                <p className="mt-1 text-sm text-slate-400">
                  Three algorithms available in this project
                </p>

              </div>

              <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">

                {algorithms.map((algorithm) => {
                  const Icon = algorithm.icon;

                  return (
                    <div
                      key={algorithm.name}
                      className="min-w-0 rounded-xl border border-slate-800 bg-slate-900 p-5 transition duration-200 hover:-translate-y-1 hover:border-violet-500/50"
                    >

                      <div className={`mb-5 inline-flex rounded-xl p-3 ${algorithm.bg}`}>

                        <Icon
                          size={23}
                          className={algorithm.color}
                        />

                      </div>

                      <h3 className="font-semibold">
                        {algorithm.name}
                      </h3>

                      <p className="mt-2 text-sm text-slate-400">
                        {algorithm.description}
                      </p>

                    </div>
                  );
                })}

              </div>

            </section>

{/* BENCHMARK SECTION */}
<section
  id="benchmarks"
  className="rounded-xl border border-slate-800 bg-slate-900 p-6"
>
  <div className="mb-5">
    <h2 className="text-lg font-bold">
      Algorithm Benchmark
    </h2>
    <p className="mt-1 text-sm text-slate-400">
      Compare the performance of all three algorithms
      under boundary-burst conditions.
    </p>
  </div>

  <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
    <div className="text-sm text-slate-400">
      Limit: 20 requests · Window: 10 seconds ·
      Total: 60 requests
    </div>

    <button
      type="button"
      onClick={handleRunBenchmark}
      disabled={benchmarkLoading}
      className="rounded-lg bg-violet-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-violet-500 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {benchmarkLoading ? "Running Benchmark..." : "Run Benchmark"}
    </button>
  </div>

  {/* BENCHMARK ERROR */}
  {benchmarkError && (
    <div className="mb-5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-sm text-rose-400">
      {benchmarkError}
    </div>
  )}

  {/* BENCHMARK RESULTS */}
  {benchmarkResult && (
    <div className="space-y-5">

      <div className="rounded-lg border border-slate-700 bg-slate-800/60 p-4">
        <p className="text-sm text-slate-400">
          Combined benchmark execution time
        </p>
        <h3 className="mt-2 text-2xl font-bold text-violet-400">
          {benchmarkResult.executionTimeMs} ms
        </h3>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">

        {Object.entries(benchmarkResult.summary || {}).map(
          ([algorithm, result]) => {

            const names = {
              fixedWindow: "Fixed Window",
              slidingWindow: "Sliding Window",
              tokenBucket: "Token Bucket",
            };

            return (
              <div
                key={algorithm}
                className="rounded-xl border border-slate-700 bg-slate-800/50 p-5"
              >
                <h3 className="font-semibold">
                  {names[algorithm] || algorithm}
                </h3>

                <p className="mt-4 text-sm text-emerald-400">
                  Allowed: {result.allowed}
                </p>

                <p className="mt-2 text-sm text-rose-400">
                  Blocked: {result.blocked}
                </p>

                <p className="mt-3 text-sm text-amber-400">
                  Excess over limit: {result.excessOverLimit}
                </p>

                {result.excessPercent !== undefined && (
                  <p className="mt-2 text-sm text-slate-400">
                    Excess percentage: {result.excessPercent}%
                  </p>
                )}

              </div>
            );
          }
        )}

      </div>
      {/* BENCHMARK CHART */}
<div className="rounded-xl border border-slate-700 bg-slate-800/50 p-5">

  <h3 className="mb-5 text-lg font-bold">
    Request Distribution
  </h3>

  <div className="h-80 w-full">

    <ResponsiveContainer width="100%" height="100%">

      <BarChart
        data={[
          {
            algorithm: "Fixed Window",
            allowed: benchmarkResult.summary.fixedWindow.allowed,
            blocked: benchmarkResult.summary.fixedWindow.blocked,
          },
          {
            algorithm: "Sliding Window",
            allowed: benchmarkResult.summary.slidingWindow.allowed,
            blocked: benchmarkResult.summary.slidingWindow.blocked,
          },
          {
            algorithm: "Token Bucket",
            allowed: benchmarkResult.summary.tokenBucket.allowed,
            blocked: benchmarkResult.summary.tokenBucket.blocked,
          },
        ]}
      >

        <CartesianGrid
          strokeDasharray="3 3"
          stroke="#334155"
        />

        <XAxis
          dataKey="algorithm"
          stroke="#94a3b8"
          tick={{ fontSize: 12 }}
        />

        <YAxis
          stroke="#94a3b8"
          allowDecimals={false}
        />

        <Tooltip />
        <Legend />

        <Bar
          dataKey="allowed"
          name="Allowed"
          fill="#10b981"
          radius={[5, 5, 0, 0]}
        />

        <Bar
          dataKey="blocked"
          name="Blocked"  
          fill="#f43f5e"
          radius={[5, 5, 0, 0]}
        />

      </BarChart>

    </ResponsiveContainer>

  </div>

</div>
    </div>
  )}

</section>


          </div>

        </main>

      </div>

    </div>
  );
}

export default App;
