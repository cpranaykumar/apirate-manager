import { useEffect, useState } from "react";
import { Play, Pause, SkipForward } from "lucide-react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { fetchBenchmarks } from "../api";

const ALGORITHMS = [
  { key: "fixedWindow", timelineKey: "fixed", label: "Fixed Window Counter" },
  { key: "slidingWindow", timelineKey: "sliding", label: "Sliding Window Counter" },
  { key: "slidingWindowLog", timelineKey: "slidingLog", label: "Sliding Window Log" },
  { key: "tokenBucket", timelineKey: "token", label: "Token Bucket" },
];

export default function BenchmarksView({ theme = "dark" }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeProfileId, setActiveProfileId] = useState("boundary_attack");
  const [scrubIdx, setScrubIdx] = useState(60);
  const [playing, setPlaying] = useState(false);

  async function load(force = false) {
    setLoading(true);
    setError("");
    try {
      const res = await fetchBenchmarks(force);
      setData(res);
      const profile = res?.trafficProfiles?.find((p) => p.id === activeProfileId);
      setScrubIdx(profile?.timeline?.length || res?.boundary?.timeline?.length || 60);
      setPlaying(false);
    } catch (err) {
      setError(err.message || "Failed to load benchmarks");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetchBenchmarks(false)
      .then((res) => {
        if (active) {
          setData(res);
          const profile = res?.trafficProfiles?.find((p) => p.id === "boundary_attack");
          setScrubIdx(profile?.timeline?.length || res?.boundary?.timeline?.length || 60);
        }
      })
      .catch((err) => {
        if (active) setError(err.message || "Failed to load benchmarks");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const profiles = data?.trafficProfiles || [];
  const activeProfile =
    profiles.find((p) => p.id === activeProfileId) ||
    profiles[0] || {
      id: "boundary_attack",
      name: "Boundary Seam Burst",
      totalRequests: data?.boundary?.config?.totalRequests || 60,
      ...(data?.boundary?.summary || {}),
      timeline: data?.boundary?.timeline || [],
    };

  const timeline = activeProfile.timeline || [];

  useEffect(() => {
    if (!playing || timeline.length === 0) return undefined;
    const timer = setInterval(() => {
      setScrubIdx((prev) => {
        if (prev >= timeline.length) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 55);
    return () => clearInterval(timer);
  }, [playing, timeline.length]);

  function handleSelectProfile(profile) {
    setActiveProfileId(profile.id);
    setPlaying(false);
    setScrubIdx(profile.timeline?.length || profile.totalRequests || 60);
  }

  const visibleSlice = timeline.slice(0, scrubIdx);
  const activeStep = visibleSlice[visibleSlice.length - 1] || null;
  const limit = data?.boundary?.config?.limit || 20;

  const comparisonChartData = ALGORITHMS.map((algo) => {
    const row = activeProfile[algo.key] || {};
    return {
      name: algo.label.replace(" Counter", "").replace(" Window", " Win"),
      allowed: row.allowed ?? 0,
      blocked: row.blocked ?? 0,
      peak10s: row.peakInAnyRollingWindow ?? 0,
    };
  });

  const latencyRows = data?.latency || [];
  const memoryRows = data?.memory || [];

  const chartGrid = theme === "dark" ? "#27272a" : "#e4e4e7";
  const chartTooltipStyle = {
    backgroundColor: theme === "dark" ? "#09090b" : "#ffffff",
    borderColor: theme === "dark" ? "#27272a" : "#e4e4e7",
    color: theme === "dark" ? "#f4f4f5" : "#18181b",
    fontSize: 11,
  };

  return (
    <div className="space-y-5">
      {/* HEADER BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {profiles.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => handleSelectProfile(p)}
              className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                activeProfile.id === p.id
                  ? "bg-emerald-500 text-zinc-950"
                  : "border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
              }`}
            >
              {p.id === "boundary_attack"
                ? "Boundary Seam Attack (60 reqs)"
                : p.id === "sustained_flood"
                ? "Sustained GPU Flood (100 reqs)"
                : "Cold Tenant Spike (50 reqs)"}
            </button>
          ))}
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => load(true)}
          className="rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3.5 py-1.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition hover:bg-zinc-100 dark:hover:bg-zinc-800 disabled:opacity-40"
        >
          {loading ? "Running..." : "Re-run Suite"}
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {data && (
        <>
          {/* UNIFIED 4-LANE COMPARISON REPLAY + RESULTS TABLE */}
          <section className="space-y-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-bold text-zinc-900 dark:text-zinc-100">{activeProfile.name}</h2>
                <p className="mt-0.5 font-mono text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
                  SLA Limit = {limit} req / 10s · Req #{activeStep?.index ?? 0}/{timeline.length} · t ={" "}
                  {activeStep ? `${activeStep.timestampMs}ms` : "—"}
                </p>
              </div>

              {timeline.length > 0 && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!playing && scrubIdx >= timeline.length) setScrubIdx(1);
                      setPlaying((p) => !p);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
                  >
                    {playing ? <Pause size={13} /> : <Play size={13} />}
                    <span>{playing ? "Pause" : "Replay Scenario"}</span>
                  </button>
                  {activeProfile.id === "boundary_attack" && (
                    <button
                      type="button"
                      onClick={() => {
                        setPlaying(false);
                        setScrubIdx(Math.min(timeline.length, 31));
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-800 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800"
                    >
                      <SkipForward size={13} />
                      <span>Seam #31</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {timeline.length > 0 && (
              <input
                aria-label="Scenario replay scrubber"
                type="range"
                min={1}
                max={timeline.length}
                value={scrubIdx}
                onChange={(e) => {
                  setPlaying(false);
                  setScrubIdx(Number(e.target.value));
                }}
                className="w-full accent-emerald-500"
              />
            )}

            {/* SINGLE UNIFIED 4-ALGORITHM COMPARISON MATRIX */}
            <div className="overflow-x-auto rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70">
              <table className="w-full min-w-[760px] text-left font-mono text-xs tabular-nums">
                <thead>
                  <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500">
                    <th className="px-4 py-2.5">Algorithm</th>
                    <th className="px-4 py-2.5">Replay Decision Stream (Green = 200 · Red = 429)</th>
                    <th className="px-4 py-2.5">Allowed</th>
                    <th className="px-4 py-2.5">Blocked</th>
                    <th className="px-4 py-2.5">Peak / 10s</th>
                    <th className="px-4 py-2.5">Excess SLA</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/80">
                  {ALGORITHMS.map((algo) => {
                    const summary = activeProfile[algo.key] || {};
                    const liveAllowed = visibleSlice.filter((s) => s[algo.timelineKey]).length;
                    const liveBlocked = visibleSlice.length - liveAllowed;
                    const isFull = scrubIdx >= timeline.length;
                    const excessPct = summary.excessPercent ?? 0;

                    return (
                      <tr key={algo.key} className="hover:bg-zinc-50 dark:hover:bg-zinc-900/50">
                        <td className="px-4 py-3 font-sans font-semibold text-zinc-900 dark:text-zinc-100">
                          {algo.label}
                        </td>
                        <td className="px-4 py-3">
                          <div
                            className="grid w-full min-w-[260px] gap-0.5"
                            style={{
                              gridTemplateColumns: `repeat(${Math.max(1, timeline.length)}, minmax(0, 1fr))`,
                            }}
                          >
                            {timeline.map((step, i) => (
                              <div
                                key={step.index}
                                className={`h-4 rounded-full ${
                                  i >= scrubIdx
                                    ? "bg-zinc-200 dark:bg-zinc-900"
                                    : step[algo.timelineKey]
                                    ? "bg-emerald-500"
                                    : "bg-rose-500"
                                }`}
                              />
                            ))}
                          </div>
                        </td>
                        <td className="px-4 py-3 text-emerald-600 dark:text-emerald-400">
                          {isFull ? summary.allowed : liveAllowed}
                        </td>
                        <td className="px-4 py-3 text-rose-600 dark:text-rose-400">
                          {isFull ? summary.blocked : liveBlocked}
                        </td>
                        <td className="px-4 py-3 text-zinc-900 dark:text-zinc-100">
                          {summary.peakInAnyRollingWindow ?? "—"}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[11px] ${
                              excessPct >= 50
                                ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                                : excessPct > 0
                                ? "bg-amber-500/15 text-amber-600 dark:text-amber-300"
                                : "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            +{excessPct}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* COMPARISON CHARTS: SCENARIO BAR CHART + OFFSET DECAY SWEEP */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5">
              <div className="mb-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Side-by-Side Comparison: Allowed vs Blocked vs Peak 10s
              </div>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
                    <XAxis dataKey="name" stroke="#71717a" tick={{ fontSize: 11 }} />
                    <YAxis stroke="#71717a" tick={{ fontSize: 11 }} />
                    <Tooltip
                      contentStyle={chartTooltipStyle}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="allowed" name="Allowed" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="blocked" name="Blocked" fill="#f43f5e" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="peak10s" name="Peak 10s" fill="#3b82f6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {data.offsetSweep && (
              <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5">
                <div className="mb-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                  Post-Boundary Offset Sweep (50ms → 9000ms)
                </div>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={data.offsetSweep}>
                      <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} />
                      <XAxis dataKey="offsetMs" stroke="#71717a" tick={{ fontSize: 11 }} />
                      <YAxis stroke="#71717a" tick={{ fontSize: 11 }} domain={[0, 45]} />
                      <Tooltip
                        contentStyle={chartTooltipStyle}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line type="monotone" dataKey="fixedAllowed" name="Fixed" stroke="#f43f5e" strokeWidth={2} />
                      <Line type="monotone" dataKey="slidingAllowed" name="Sliding Counter" stroke="#06b6d4" strokeWidth={2} />
                      <Line type="monotone" dataKey="tokenAllowed" name="Token Bucket" stroke="#3b82f6" strokeWidth={2} />
                      <Line type="monotone" dataKey="slidingLogAllowed" name="Exact Log" stroke="#8b5cf6" strokeDasharray="4 4" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </section>

          {/* UNIFIED PERFORMANCE & MEMORY COMPARISON */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70">
              <div className="border-b border-zinc-200 dark:border-zinc-800 px-4 py-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Execution Latency Comparison (100,000 ops · 1,000 API keys)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500">
                      <th className="px-4 py-2.5">Algorithm</th>
                      <th className="px-4 py-2.5">Time</th>
                      <th className="px-4 py-2.5">p50 (ns)</th>
                      <th className="px-4 py-2.5">p99 (ns)</th>
                      <th className="px-4 py-2.5">Ops/s</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/70">
                    {latencyRows.map((row) => (
                      <tr key={row.algorithm}>
                        <td className="px-4 py-2.5 font-sans text-zinc-800 dark:text-zinc-200">{row.label}</td>
                        <td className="px-4 py-2.5 text-zinc-500 dark:text-zinc-400">{row.timeComplexity}</td>
                        <td className="px-4 py-2.5 text-zinc-800 dark:text-zinc-200">{row.p50Ns}</td>
                        <td className="px-4 py-2.5 text-zinc-800 dark:text-zinc-200">{row.p99Ns}</td>
                        <td className="px-4 py-2.5 text-blue-600 dark:text-blue-400">{row.opsPerSec.toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70">
              <div className="border-b border-zinc-200 dark:border-zinc-800 px-4 py-3 text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Memory Footprint Comparison (10,000 active API keys · limit = 50)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-zinc-200 dark:border-zinc-800 text-[11px] text-zinc-500">
                      <th className="px-4 py-2.5">Algorithm</th>
                      <th className="px-4 py-2.5">Space</th>
                      <th className="px-4 py-2.5">Stored Items</th>
                      <th className="px-4 py-2.5">Bytes / Key</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800/70">
                    {memoryRows.map((row) => (
                      <tr key={row.algorithm}>
                        <td className="px-4 py-2.5 font-sans text-zinc-800 dark:text-zinc-200">{row.label}</td>
                        <td className="px-4 py-2.5 text-zinc-500 dark:text-zinc-400">{row.spaceComplexity}</td>
                        <td className="px-4 py-2.5 text-zinc-800 dark:text-zinc-200">
                          {row.totalStoredPrimitives.toLocaleString()}
                        </td>
                        <td className="px-4 py-2.5 text-violet-600 dark:text-violet-400">{row.bytesPerClient} B</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
