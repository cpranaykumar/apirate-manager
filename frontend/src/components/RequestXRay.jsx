import { useEffect, useState } from "react";
import { Play, ChevronDown, ChevronUp } from "lucide-react";

const ALGO_NAMES = {
  fixedWindow: "Fixed",
  slidingWindow: "Sliding",
  tokenBucket: "Token",
};

function RequestXRayContent({ entry }) {
  const [expandedStep, setExpandedStep] = useState(null);
  const [showHeaders, setShowHeaders] = useState(false);
  const trace = entry?.body?.trace || [];
  const [revealedSteps, setRevealedSteps] = useState(trace.length || 6);
  const [replaying, setReplaying] = useState(false);

  useEffect(() => {
    if (!replaying) return undefined;
    const timer = setInterval(() => {
      setRevealedSteps((prev) => {
        if (prev >= trace.length) {
          setReplaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 240);
    return () => clearInterval(timer);
  }, [replaying, trace.length]);

  const { status, clientDurationMs, wireHeaders, body, endpoint } = entry;
  const shadow = body?.shadowComparison;
  const headerEntries = Object.entries(
    Object.keys(wireHeaders || {}).length > 0 ? wireHeaders : body?.headers || {},
  );

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/40">
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/80 px-4 py-3">
        <div className="flex items-center gap-2.5 font-mono text-xs">
          <span
            className={`font-semibold ${
              status === 200
                ? "text-emerald-400"
                : status === 429
                ? "text-rose-400"
                : "text-amber-400"
            }`}
          >
            {status}
          </span>
          <span className="text-zinc-300">{endpoint}</span>
          <span className="text-zinc-600">·</span>
          <span className="text-zinc-500 tabular-nums">{clientDurationMs}ms</span>
        </div>

        {trace.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setRevealedSteps(1);
              setReplaying(true);
            }}
            className="inline-flex items-center gap-1 rounded border border-zinc-800 px-2 py-1 text-[11px] text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
          >
            <Play size={11} />
            <span>{replaying ? "Replaying..." : "Replay"}</span>
          </button>
        )}
      </div>

      {/* 3-Way Shadow Verdict Strip */}
      {shadow?.decisions && (
        <div className="grid grid-cols-3 divide-x divide-zinc-800/80 border-b border-zinc-800/80">
          {Object.entries(shadow.decisions).map(([algo, res]) => {
            const isPrimary = shadow.primary === algo;
            return (
              <div key={algo} className="px-3.5 py-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className={isPrimary ? "font-medium text-zinc-100" : "text-zinc-500"}>
                    {ALGO_NAMES[algo] || algo}
                    {isPrimary ? " *" : ""}
                  </span>
                  <span
                    className={`font-mono text-[11px] ${
                      res.allowed ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {res.allowed ? "ALLOW" : "BLOCK"}
                  </span>
                </div>
                <p className="mt-0.5 truncate font-mono text-[10px] text-zinc-500">{res.metric}</p>
              </div>
            );
          })}
        </div>
      )}

      {shadow?.diverged && (
        <div className="border-b border-zinc-800/80 bg-amber-500/5 px-4 py-2 font-mono text-[11px] text-amber-300">
          {shadow.divergenceSummary}
        </div>
      )}

      {/* Minimal Step-by-Step Pipeline */}
      <div className="divide-y divide-zinc-800/60">
        {trace.slice(0, revealedSteps).map((step) => {
          const isOpen = expandedStep === step.step;
          const dotColor =
            step.status === "pass"
              ? "bg-emerald-400"
              : step.status === "warn"
              ? "bg-amber-400"
              : "bg-rose-400";
          return (
            <div key={step.step}>
              <button
                type="button"
                onClick={() => setExpandedStep(isOpen ? null : step.step)}
                className="flex w-full items-start gap-3 px-4 py-2.5 text-left transition hover:bg-zinc-900/70"
              >
                <span className="mt-1 flex items-center gap-2 font-mono text-[11px] text-zinc-500 tabular-nums">
                  <span className={`h-1.5 w-1.5 rounded-full ${dotColor}`} />
                  0{step.step}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium text-zinc-200">{step.title}</div>
                  <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
                    {step.summary}
                  </div>
                </div>
              </button>
              {isOpen && step.detail && (
                <pre className="mx-4 mb-3 overflow-x-auto rounded border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-300">
                  {JSON.stringify(step.detail, null, 2)}
                </pre>
              )}
            </div>
          );
        })}
      </div>

      {/* Collapsible HTTP Headers */}
      <div className="border-t border-zinc-800/80">
        <button
          type="button"
          onClick={() => setShowHeaders((v) => !v)}
          className="flex w-full items-center justify-between px-4 py-2.5 text-xs text-zinc-400 transition hover:text-zinc-200"
        >
          <span className="font-mono">Headers ({headerEntries.length})</span>
          {showHeaders ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
        </button>

        {showHeaders && headerEntries.length > 0 && (
          <div className="border-t border-zinc-800/60 px-4 py-2">
            <table className="w-full text-left font-mono text-[11px]">
              <tbody className="divide-y divide-zinc-800/50">
                {headerEntries.map(([name, value]) => (
                  <tr key={name}>
                    <td className="py-1.5 pr-4 text-zinc-400">{name}</td>
                    <td
                      className={`py-1.5 break-all ${
                        name.toLowerCase() === "retry-after" ? "text-rose-400" : "text-zinc-200"
                      }`}
                    >
                      {String(value)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function RequestXRay({ entry }) {
  if (!entry) {
    return (
      <div className="rounded-xl border border-dashed border-zinc-800 px-6 py-10 text-center text-xs text-zinc-500">
        Send a request to inspect its 6-step gateway trace and HTTP headers.
      </div>
    );
  }

  return <RequestXRayContent key={entry.id} entry={entry} />;
}
