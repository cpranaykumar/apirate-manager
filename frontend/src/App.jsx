import { useState, useEffect, useCallback } from "react";
import {
  checkBackendHealth,
  runSimulation,
  runBenchmark,
  fetchBenchmarkSuite,
  resetCounters,
  fetchDemoPersonas,
  mintCustomToken,
  fetchAiPresets,
  sendAiRequest,
  fetchPolicies,
  updatePolicy,
  resetPolicies,
  resetGatewayCounters,
  API_BASE_URL,
} from "./api";
import { RotateCcw, Search } from "lucide-react";
import PersonaBar from "./components/PersonaBar";
import AiSandbox from "./components/AiSandbox";
import RequestXRay from "./components/RequestXRay";
import LiveGauges from "./components/LiveGauges";
import AdminPolicyStudio from "./components/AdminPolicyStudio";
import BenchmarkArena from "./components/BenchmarkArena";

const FALLBACK_ENDPOINTS = [
  {
    endpoint: "/v1/ai/interview-hint",
    label: "Interview Hint",
    algorithm: "tokenBucket",
    windowSeconds: 10,
    limits: { free: 5, pro: 15, campus: 40 },
  },
  {
    endpoint: "/v1/ai/mock-interview",
    label: "Mock Interview",
    algorithm: "slidingWindow",
    windowSeconds: 10,
    limits: { free: 3, pro: 8, campus: 25 },
  },
  {
    endpoint: "/v1/ai/resume-review",
    label: "Resume Review",
    algorithm: "slidingWindow",
    windowSeconds: 10,
    limits: { free: 1, pro: 4, campus: 12 },
  },
];

function decodeJwtPayload(token) {
  if (!token || typeof token !== "string") return null;
  const part = token.split(".")[1];
  if (!part) return null;
  try {
    const padded = part + "=".repeat((4 - (part.length % 4)) % 4);
    const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
    const binary = atob(base64);
    const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

const TABS = [
  { id: "gateway", label: "Gateway" },
  { id: "policies", label: "Policies" },
  { id: "benchmarks", label: "Benchmarks" },
  { id: "simulator", label: "Simulator" },
  { id: "history", label: "History" },
];

export default function App() {
  const [activeSection, setActiveSection] = useState("gateway");
  const [backendStatus, setBackendStatus] = useState("checking");
  const [toast, setToast] = useState(null);

  const showToast = useCallback((type, text) => {
    setToast({ type, text, key: Date.now() });
  }, []);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  // Simulator state
  const [selectedAlgorithm, setSelectedAlgorithm] = useState("all");
  const [clientId, setClientId] = useState("merchant-demo");
  const [limit, setLimit] = useState(5);
  const [windowSeconds, setWindowSeconds] = useState(10);
  const [requestCount, setRequestCount] = useState(10);
  const [simulationResult, setSimulationResult] = useState(null);
  const [simulationLoading, setSimulationLoading] = useState(false);
  const [simulationError, setSimulationError] = useState("");
  const [resetLoading, setResetLoading] = useState(false);

  // Benchmark state
  const [benchmarkResult, setBenchmarkResult] = useState(null);
  const [suiteResult, setSuiteResult] = useState(null);
  const [benchmarkLoading, setBenchmarkLoading] = useState(false);
  const [benchmarkError, setBenchmarkError] = useState("");

  // Gateway state
  const [personas, setPersonas] = useState([]);
  const [activePersonaId, setActivePersonaId] = useState("student-free");
  const [minting, setMinting] = useState(false);
  const [policiesData, setPoliciesData] = useState(null);
  const [policyBusy, setPolicyBusy] = useState(false);
  const [policyStatus, setPolicyStatus] = useState(null);
  const [presets, setPresets] = useState([]);
  const [selectedEndpoint, setSelectedEndpoint] = useState(FALLBACK_ENDPOINTS[0].endpoint);
  const [promptByEndpoint, setPromptByEndpoint] = useState({});
  const [gatewayHistory, setGatewayHistory] = useState([]);
  const [selectedGatewayId, setSelectedGatewayId] = useState(null);
  const [sending, setSending] = useState(false);
  const [historySearch, setHistorySearch] = useState("");

  useEffect(() => {
    let active = true;
    checkBackendHealth()
      .then(() => active && setBackendStatus("connected"))
      .catch(() => active && setBackendStatus("disconnected"));
    fetchDemoPersonas()
      .then((list) => active && Array.isArray(list) && list.length > 0 && setPersonas(list))
      .catch(() => {});
    fetchPolicies()
      .then((data) => active && setPoliciesData(data))
      .catch(() => {});
    fetchAiPresets()
      .then((list) => active && Array.isArray(list) && setPresets(list))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleRunSuite = useCallback(async () => {
    setBenchmarkLoading(true);
    setBenchmarkError("");
    try {
      const data = await fetchBenchmarkSuite();
      setSuiteResult(data);
      setBenchmarkResult(null);
    } catch (error) {
      setBenchmarkError(error.message || "Benchmark suite failed.");
    } finally {
      setBenchmarkLoading(false);
    }
  }, []);

  const endpoints = policiesData?.endpoints?.length ? policiesData.endpoints : FALLBACK_ENDPOINTS;
  const activePersona = personas.find((p) => p.id === activePersonaId) || null;
  const activeToken = activePersonaId === "no-token" ? null : activePersona?.token || null;
  const activeClaims = decodeJwtPayload(activeToken);
  const activeTier = activeClaims?.tier || activePersona?.tier || null;
  const activeSub = activeClaims?.sub || activePersona?.sub || null;

  const prompt =
    promptByEndpoint[selectedEndpoint] ??
    presets.find((p) => p.endpoint === selectedEndpoint)?.prompt ??
    "";

  const latestGatewayEntry = gatewayHistory[0] || null;
  const selectedGatewayEntry =
    gatewayHistory.find((e) => e.id === selectedGatewayId) || latestGatewayEntry;
  const simClockActive =
    latestGatewayEntry?.body?.trace?.find((s) => s.step === 3)?.detail?.clockMode === "simulated";

  async function fireGatewayRequests({ count = 1, timestamps = null, paceMs = 0 } = {}) {
    setSending(true);
    try {
      const total = timestamps ? timestamps.length : count;
      const fired = [];
      for (let i = 0; i < total; i++) {
        const entry = await sendAiRequest({
          endpoint: selectedEndpoint,
          token: activeToken,
          prompt,
          simTimestampMs: timestamps ? timestamps[i] : undefined,
        });
        fired.push(entry);
        setGatewayHistory((prev) => [entry, ...prev].slice(0, 100));
        setSelectedGatewayId(entry.id);
        if (paceMs > 0 && i < total - 1) {
          await new Promise((r) => setTimeout(r, paceMs));
        }
      }
      if (fired.length > 1) {
        const allowed = fired.filter((e) => e.status === 200).length;
        const blocked = fired.filter((e) => e.status === 429).length;
        showToast(blocked > 0 ? "warn" : "success", `${allowed} allowed · ${blocked} blocked`);
      }
    } catch (error) {
      showToast("error", error.message);
    } finally {
      setSending(false);
    }
  }

  async function handleBoundaryAttack() {
    if (!activeToken) {
      fireGatewayRequests({ count: 1 });
      return;
    }
    const policy = endpoints.find((e) => e.endpoint === selectedEndpoint);
    const windowMs = (policy?.windowSeconds ?? 10) * 1000;
    const tierLimit = policy?.limits?.[activeTier] ?? 3;
    const preCount = Math.min(Math.max(tierLimit, 1), 40);
    const timestamps = [
      ...Array.from({ length: preCount }, (_, i) => windowMs - 500 + i * 10),
      ...Array.from({ length: 5 }, (_, i) => windowMs + 50 + i * 10),
    ];
    try {
      await resetGatewayCounters({ clientId: activeSub, endpoint: selectedEndpoint });
    } catch {
      // ignore
    }
    fireGatewayRequests({ timestamps, paceMs: 35 });
  }

  async function handleQuickSwitchAlgorithm(endpoint, algorithm) {
    try {
      const data = await updatePolicy({ endpoint, algorithm });
      setPoliciesData(data);
      showToast("success", `${endpoint} → ${algorithm}`);
    } catch (error) {
      showToast("error", error.message);
    }
  }

  async function handleMintCustomToken({ sub, tier, org }) {
    setMinting(true);
    try {
      const data = await mintCustomToken({ sub, tier, org, name: sub });
      const persona = {
        id: "custom",
        label: sub,
        name: sub,
        sub: data.claims?.sub || sub,
        tier: data.claims?.tier || tier,
        org: data.claims?.org || org,
        token: data.token,
      };
      setPersonas((prev) => [...prev.filter((p) => p.id !== "custom"), persona]);
      setActivePersonaId("custom");
      showToast("success", `JWT activated: ${sub} (${persona.tier})`);
    } catch (error) {
      showToast("error", error.message);
    } finally {
      setMinting(false);
    }
  }

  async function handleSaveEndpointPolicy({ endpoint, algorithm, windowSeconds: winSec, limits }) {
    setPolicyBusy(true);
    try {
      let latest;
      for (const [tierKey, tierLimit] of Object.entries(limits)) {
        latest = await updatePolicy({
          endpoint,
          tier: tierKey,
          limit: tierLimit,
          windowSeconds: winSec,
          algorithm,
        });
      }
      if (latest) setPoliciesData(latest);
      setPolicyStatus({ type: "success", text: `Saved ${endpoint}` });
    } catch (error) {
      setPolicyStatus({ type: "error", text: error.message });
    } finally {
      setPolicyBusy(false);
    }
  }

  async function handleResetPolicies() {
    setPolicyBusy(true);
    try {
      const data = await resetPolicies();
      setPoliciesData(data);
      setPolicyStatus({ type: "success", text: "Defaults restored." });
    } catch (error) {
      setPolicyStatus({ type: "error", text: error.message });
    } finally {
      setPolicyBusy(false);
    }
  }

  async function handleResetGatewayCounters() {
    setPolicyBusy(true);
    try {
      await resetGatewayCounters({});
      setPolicyStatus({ type: "success", text: "Quotas reset." });
      showToast("success", "Quotas reset");
    } catch (error) {
      showToast("error", error.message);
    } finally {
      setPolicyBusy(false);
    }
  }

  async function handleRunSimulation() {
    if (!clientId.trim()) {
      setSimulationError("Client ID is required.");
      return;
    }
    setSimulationLoading(true);
    setSimulationError("");
    try {
      const data = await runSimulation({
        clientId: clientId.trim(),
        algorithm: selectedAlgorithm,
        limit: Number(limit),
        windowSeconds: Number(windowSeconds),
        count: Number(requestCount),
      });
      setSimulationResult(data);
    } catch (error) {
      setSimulationError(error.message || "Simulation failed.");
    } finally {
      setSimulationLoading(false);
    }
  }

  async function handleResetCounters() {
    if (!clientId.trim()) return;
    setResetLoading(true);
    try {
      await resetCounters({ clientId: clientId.trim(), algorithm: "all" });
      setSimulationResult(null);
      showToast("success", `Reset ${clientId.trim()}`);
    } catch (error) {
      setSimulationError(error.message);
    } finally {
      setResetLoading(false);
    }
  }

  async function handleRunBoundary() {
    setBenchmarkLoading(true);
    setBenchmarkError("");
    try {
      const data = await runBenchmark({ limit: 20, windowSeconds: 10, totalRequests: 60 });
      setBenchmarkResult(data);
      setSuiteResult(null);
    } catch (error) {
      setBenchmarkError(error.message);
    } finally {
      setBenchmarkLoading(false);
    }
  }

  const q = historySearch.trim().toLowerCase();
  const filteredGatewayHistory = !q
    ? gatewayHistory
    : gatewayHistory.filter((e) =>
        [e.endpoint, e.status, e.body?.policy?.tier, e.body?.client?.sub, e.body?.error]
          .join(" ")
          .toLowerCase()
          .includes(q),
      );

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Slim Precision Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6 overflow-x-auto">
            <span className="shrink-0 font-mono text-sm font-semibold tracking-tight text-zinc-100">
              ApiRate
            </span>
            <nav className="flex items-center gap-1">
              {TABS.map((tab) => {
                const active = activeSection === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      setActiveSection(tab.id);
                      if (tab.id === "benchmarks" && !suiteResult && !benchmarkResult && !benchmarkLoading) {
                        handleRunSuite();
                      }
                    }}
                    className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                      active
                        ? "bg-zinc-800 text-zinc-100"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {tab.label}
                    {tab.id === "history" && gatewayHistory.length > 0 && (
                      <span className="ml-1.5 font-mono text-[10px] text-zinc-500">
                        {gatewayHistory.length}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-3">
            <span className="hidden items-center gap-1.5 font-mono text-[11px] text-zinc-400 sm:inline-flex">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  backendStatus === "connected"
                    ? "bg-emerald-500"
                    : backendStatus === "disconnected"
                    ? "bg-rose-500"
                    : "bg-amber-500"
                }`}
              />
              {backendStatus === "connected" ? "10s live" : backendStatus}
            </span>
            <button
              type="button"
              onClick={handleResetGatewayCounters}
              disabled={policyBusy}
              className="inline-flex items-center gap-1.5 rounded-md border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
            >
              <RotateCcw size={12} />
              <span>Reset</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
        {activeSection === "gateway" && (
          <div className="space-y-5">
            <PersonaBar
              personas={personas}
              activePersonaId={activePersonaId}
              activeToken={activeToken}
              onSelectPersona={setActivePersonaId}
              onMintCustomToken={handleMintCustomToken}
              minting={minting}
            />

            <AiSandbox
              endpoints={endpoints}
              selectedEndpoint={selectedEndpoint}
              onSelectEndpoint={setSelectedEndpoint}
              onQuickSwitchAlgorithm={handleQuickSwitchAlgorithm}
              presets={presets}
              prompt={prompt}
              onChangePrompt={(value) =>
                setPromptByEndpoint((prev) => ({ ...prev, [selectedEndpoint]: value }))
              }
              activeTier={activeTier}
              activeToken={activeToken}
              apiBaseUrl={API_BASE_URL}
              onSendOne={() => fireGatewayRequests({ count: 1 })}
              onSendBurst={(n) => fireGatewayRequests({ count: n, paceMs: 50 })}
              onBoundaryAttack={handleBoundaryAttack}
              sending={sending}
              latestResponse={latestGatewayEntry}
            />

            <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-5">
              <div className="min-w-0 lg:col-span-3">
                <RequestXRay entry={selectedGatewayEntry} />
              </div>
              <div className="min-w-0 lg:col-span-2">
                <LiveGauges
                  history={gatewayHistory}
                  selectedId={selectedGatewayEntry?.id}
                  onSelectEntry={(entry) => setSelectedGatewayId(entry.id)}
                  latestEntry={latestGatewayEntry}
                  simClockActive={simClockActive}
                />
              </div>
            </div>
          </div>
        )}

        {activeSection === "policies" && (
          <AdminPolicyStudio
            policiesData={policiesData}
            onSaveEndpointPolicy={handleSaveEndpointPolicy}
            onResetPolicies={handleResetPolicies}
            onResetCounters={handleResetGatewayCounters}
            busy={policyBusy}
            statusMessage={policyStatus}
          />
        )}

        {activeSection === "benchmarks" && (
          <BenchmarkArena
            benchmarkResult={benchmarkResult}
            suiteResult={suiteResult}
            loading={benchmarkLoading}
            error={benchmarkError}
            onRunBoundary={handleRunBoundary}
            onRunSuite={handleRunSuite}
          />
        )}

        {activeSection === "simulator" && (
          <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
              <select
                aria-label="Algorithm"
                value={selectedAlgorithm}
                onChange={(e) => setSelectedAlgorithm(e.target.value)}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 outline-none focus:border-zinc-600"
              >
                <option value="all">All Algorithms</option>
                <option value="fixedWindow">Fixed Window</option>
                <option value="slidingWindow">Sliding Window</option>
                <option value="tokenBucket">Token Bucket</option>
              </select>
              <input
                aria-label="Client ID"
                type="text"
                value={clientId}
                onChange={(e) => setClientId(e.target.value)}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600"
              />
              <input
                aria-label="Limit"
                type="number"
                min="1"
                value={limit}
                onChange={(e) => setLimit(Number(e.target.value))}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600"
              />
              <input
                aria-label="Window Seconds"
                type="number"
                min="1"
                value={windowSeconds}
                onChange={(e) => setWindowSeconds(Number(e.target.value))}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600"
              />
              <input
                aria-label="Request Count"
                type="number"
                min="1"
                value={requestCount}
                onChange={(e) => setRequestCount(Number(e.target.value))}
                className="rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600"
              />
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={handleRunSimulation}
                disabled={simulationLoading || resetLoading}
                className="rounded-md bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 hover:bg-white disabled:opacity-50"
              >
                {simulationLoading ? "Running..." : "Run"}
              </button>
              <button
                type="button"
                onClick={handleResetCounters}
                disabled={resetLoading || !clientId.trim()}
                className="rounded-md border border-zinc-800 px-3 py-1.5 text-xs text-zinc-300 hover:border-zinc-700 disabled:opacity-50"
              >
                Reset Client
              </button>
            </div>

            {simulationError && <p className="text-xs text-rose-400">{simulationError}</p>}

            {simulationResult && (
              <div className="grid grid-cols-1 divide-y divide-zinc-800 rounded-lg border border-zinc-800 bg-zinc-950 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                {Object.entries(simulationResult.results || {}).map(([algorithm, result]) => {
                  const allowed = result.allowedCount ?? (result.allowed ? 1 : 0);
                  const blocked = result.blockedCount ?? (result.allowed ? 0 : 1);
                  return (
                    <div key={algorithm} className="p-4 font-mono text-xs">
                      <div className="font-sans text-zinc-400">{algorithm}</div>
                      <div className="mt-2 flex gap-4 tabular-nums">
                        <span className="text-emerald-400">{allowed} allowed</span>
                        <span className="text-rose-400">{blocked} blocked</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {activeSection === "history" && (
          <section className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <span className="font-mono text-xs text-zinc-500">
                {filteredGatewayHistory.length} calls
              </span>
              <label className="relative block w-64">
                <Search
                  size={13}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-zinc-500"
                />
                <input
                  type="search"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Filter..."
                  className="w-full rounded-md border border-zinc-800 bg-zinc-900 py-1.5 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-zinc-600"
                />
              </label>
            </div>

            <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/40">
              <table className="w-full min-w-[640px] text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500">
                    <th className="px-4 py-2.5">Time</th>
                    <th className="px-4 py-2.5">Endpoint</th>
                    <th className="px-4 py-2.5">Client</th>
                    <th className="px-4 py-2.5">Status</th>
                    <th className="px-4 py-2.5">Rem</th>
                    <th className="px-4 py-2.5">Algorithm</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/60 font-mono">
                  {filteredGatewayHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="px-4 py-8 text-center font-sans text-zinc-500">
                        No requests recorded.
                      </td>
                    </tr>
                  ) : (
                    filteredGatewayHistory.map((entry) => (
                      <tr
                        key={entry.id}
                        onClick={() => {
                          setSelectedGatewayId(entry.id);
                          setActiveSection("gateway");
                        }}
                        className="cursor-pointer transition hover:bg-zinc-900/80"
                      >
                        <td className="px-4 py-2.5 text-zinc-500">{entry.timestamp}</td>
                        <td className="px-4 py-2.5 text-zinc-200">{entry.endpoint}</td>
                        <td className="px-4 py-2.5 text-zinc-400">
                          {entry.body?.client?.sub || "—"} ({entry.body?.policy?.tier || "—"})
                        </td>
                        <td
                          className={`px-4 py-2.5 ${
                            entry.status === 200
                              ? "text-emerald-400"
                              : entry.status === 429
                              ? "text-rose-400"
                              : "text-amber-400"
                          }`}
                        >
                          {entry.status}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-300 tabular-nums">
                          {entry.wireHeaders?.["x-ratelimit-remaining"] ?? "—"}
                        </td>
                        <td className="px-4 py-2.5 text-zinc-400">
                          {entry.body?.policy?.algorithm || "—"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>

      {toast && (
        <div
          key={toast.key}
          role="status"
          className="fixed bottom-4 right-4 z-50 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2 font-mono text-xs text-zinc-200"
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
