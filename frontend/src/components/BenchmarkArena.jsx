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

const ALGO_LABELS = {
  fixedWindow: "Fixed Window",
  slidingWindow: "Sliding Counter",
  tokenBucket: "Token Bucket",
  slidingWindowLog: "Exact Log",
};

export default function BenchmarkArena({
  benchmarkResult,
  suiteResult,
  loading,
  error,
  onRunBoundary,
  onRunSuite,
}) {
  const [scrubIdx, setScrubIdx] = useState(31);
  const [playing, setPlaying] = useState(false);

  const timeline = benchmarkResult?.timeline || suiteResult?.boundary?.timeline || [];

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
    }, 85);
    return () => clearInterval(timer);
  }, [playing, timeline.length]);

  const activeBoundary = suiteResult?.boundary || benchmarkResult;
  const activeStep = timeline[Math.min(timeline.length - 1, Math.max(0, scrubIdx - 1))];

  return (
    <section className="space-y-6">
      {/* Top Action Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="font-mono text-xs text-zinc-400">
          60 requests across 10s boundary · limit 20
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRunBoundary}
            disabled={loading}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
          >
            Boundary Only
          </button>
          <button
            type="button"
            onClick={onRunSuite}
            disabled={loading}
            className="rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
          >
            {loading ? "Running..." : "Run Full Suite"}
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
          {error}
        </div>
      )}

      {activeBoundary?.summary && (
        <>
          {/* 4-Column Metric Strip */}
          <div className="grid grid-cols-2 divide-y divide-zinc-800/80 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900/40 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
            {Object.entries(activeBoundary.summary).map(([algo, res]) => {
              const isSpike = res.excessOverLimit > 1;
              return (
                <div key={algo} className="p-4">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-400">{ALGO_LABELS[algo] || algo}</span>
                    <span
                      className={`font-mono text-[11px] tabular-nums ${
                        isSpike ? "text-rose-400" : "text-emerald-400"
                      }`}
                    >
                      +{res.excessPercent ?? 0}%
                    </span>
                  </div>
                  <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
                    {res.allowed}
                    <span className="ml-1.5 text-xs font-normal text-zinc-500">
                      / {res.blocked} blk
                    </span>
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
                    peak {res.peakInAnyRollingWindow ?? res.allowed} in 10s
                  </p>
                </div>
              );
            })}
          </div>

          {/* Interactive 60-Request Scrubber */}
          {timeline.length > 0 && (
            <div className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-mono text-xs text-zinc-300 tabular-nums">
                  #{activeStep?.index}/{timeline.length} · {activeStep?.timestampMs?.toLocaleString()}ms
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      if (!playing && scrubIdx >= timeline.length) setScrubIdx(1);
                      setPlaying((p) => !p);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-zinc-100 px-2.5 py-1 text-xs font-medium text-zinc-950 hover:bg-white"
                  >
                    {playing ? <Pause size={12} /> : <Play size={12} />}
                    <span>{playing ? "Pause" : "Play"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPlaying(false);
                      setScrubIdx(Math.min(timeline.length, 31));
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-zinc-800 px-2.5 py-1 text-xs text-zinc-300 hover:border-zinc-700"
                  >
                    <SkipForward size={12} />
                    <span>#31</span>
                  </button>
                </div>
              </div>

              <input
                aria-label="Timeline scrubber"
                type="range"
                min={1}
                max={timeline.length}
                value={scrubIdx}
                onChange={(e) => {
                  setPlaying(false);
                  setScrubIdx(Number(e.target.value));
                }}
                className="w-full accent-zinc-200"
              />

              <div className="space-y-1.5 overflow-x-auto">
                <div className="min-w-[520px] space-y-1.5">
                  {[
                    { key: "fixed", label: "Fixed" },
                    { key: "sliding", label: "Sliding" },
                    { key: "token", label: "Token" },
                    { key: "slidingLog", label: "Exact Log" },
                  ].map((lane) => (
                    <div key={lane.key} className="flex items-center gap-3 text-xs">
                      <span className="w-20 shrink-0 text-zinc-400">{lane.label}</span>
                      <div
                        className="grid flex-1 gap-0.5"
                        style={{ gridTemplateColumns: `repeat(${timeline.length}, minmax(0, 1fr))` }}
                      >
                        {timeline.map((step, i) => {
                          const ok = Boolean(step[lane.key]);
                          const active = i + 1 === scrubIdx;
                          return (
                            <button
                              key={step.index}
                              type="button"
                              onClick={() => {
                                setPlaying(false);
                                setScrubIdx(step.index);
                              }}
                              title={`#${step.index} @ ${step.timestampMs}ms: ${ok ? "ALLOW" : "BLOCK"}`}
                              className={`h-4 rounded-[1px] transition ${
                                ok ? "bg-emerald-500" : "bg-rose-500"
                              } ${i + 1 <= scrubIdx ? "opacity-100" : "opacity-20"} ${
                                active ? "ring-1 ring-white" : ""
                              }`}
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {activeStep?.details && (
                <div className="grid grid-cols-1 gap-2 border-t border-zinc-800/80 pt-3 font-mono text-[11px] text-zinc-400 sm:grid-cols-3">
                  <div>
                    Fixed: w{activeStep.details.fixed?.windowKey} ({activeStep.details.fixed?.count}/
                    {activeStep.details.fixed?.limit})
                  </div>
                  <div>
                    Sliding: {activeStep.details.sliding?.prevCount}×{activeStep.details.sliding?.weight} +{" "}
                    {activeStep.details.sliding?.currCount} = {activeStep.details.sliding?.effectiveCount}
                  </div>
                  <div>
                    Token: {activeStep.details.token?.tokens}/{activeStep.details.token?.capacity}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Charts */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
              <h3 className="mb-3 text-xs font-medium text-zinc-300">Boundary Distribution</h3>
              <div className="h-64 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={Object.entries(activeBoundary.summary).map(([k, v]) => ({
                      algorithm: ALGO_LABELS[k] || k,
                      allowed: v.allowed,
                      blocked: v.blocked,
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                    <XAxis dataKey="algorithm" stroke="#71717a" tick={{ fontSize: 11 }} />
                    <YAxis stroke="#71717a" tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip
                      contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", fontSize: 12 }}
                    />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="allowed" name="Allowed" fill="#10b981" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="blocked" name="Blocked" fill="#f43f5e" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {suiteResult?.offsetSweep && (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
                <h3 className="mb-3 text-xs font-medium text-zinc-300">
                  Offset Decay (50ms → 9000ms)
                </h3>
                <div className="h-64 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={suiteResult.offsetSweep}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                      <XAxis dataKey="offsetMs" stroke="#71717a" tick={{ fontSize: 11 }} />
                      <YAxis stroke="#71717a" tick={{ fontSize: 11 }} domain={[0, 45]} />
                      <Tooltip
                        contentStyle={{ backgroundColor: "#09090b", borderColor: "#27272a", fontSize: 12 }}
                      />
                      <Legend wrapperStyle={{ fontSize: 11 }} />
                      <Line type="monotone" dataKey="fixedAllowed" name="Fixed" stroke="#f43f5e" strokeWidth={1.75} dot={false} />
                      <Line type="monotone" dataKey="slidingAllowed" name="Sliding" stroke="#10b981" strokeWidth={1.75} dot={false} />
                      <Line type="monotone" dataKey="tokenAllowed" name="Token" stroke="#f4f4f5" strokeWidth={1.75} dot={false} />
                      <Line type="monotone" dataKey="slidingLogAllowed" name="Exact Log" stroke="#71717a" strokeDasharray="4 4" strokeWidth={1.5} dot={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            )}
          </div>
        </>
      )}

      {/* Suite Tables */}
      {suiteResult && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/40 lg:col-span-2">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800 text-[11px] uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-2.5">Algorithm (250k ops)</th>
                  <th className="px-4 py-2.5">Space</th>
                  <th className="px-4 py-2.5">Primitives</th>
                  <th className="px-4 py-2.5">Ops/s</th>
                  <th className="px-4 py-2.5">Latency</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70 font-mono tabular-nums">
                {suiteResult.scaleAndMemory.map((row) => (
                  <tr key={row.algorithm}>
                    <td className="px-4 py-2.5 font-sans text-zinc-200">{row.label}</td>
                    <td className="px-4 py-2.5 text-zinc-400">{row.spaceComplexity}</td>
                    <td className="px-4 py-2.5 text-zinc-300">
                      {row.totalStoredPrimitives.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-emerald-400">
                      {row.opsPerSec.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-zinc-300">{row.avgLatencyNs}ns</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {suiteResult.concurrencyRace && (
            <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-900/40 text-xs">
              <div className="px-4 py-2.5 font-medium text-zinc-300">
                Same-ms Concurrency ({suiteResult.concurrencyRace.concurrentRequests} req / limit{" "}
                {suiteResult.concurrencyRace.limit})
              </div>
              <div className="flex items-center justify-between px-4 py-3 font-mono">
                <span className="font-sans text-zinc-400">Naive Async</span>
                <span className="text-rose-400 tabular-nums">
                  {suiteResult.concurrencyRace.naiveAsyncAllowed} (+
                  {suiteResult.concurrencyRace.naiveOvershoot})
                </span>
              </div>
              <div className="flex items-center justify-between px-4 py-3 font-mono">
                <span className="font-sans text-zinc-400">Atomic / Serialized</span>
                <span className="text-emerald-400 tabular-nums">
                  {suiteResult.concurrencyRace.atomicAllowed} (+
                  {suiteResult.concurrencyRace.atomicOvershoot})
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
