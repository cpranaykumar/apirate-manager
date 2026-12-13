import { useEffect, useState } from "react";

export default function LiveGauges({
  history,
  selectedId,
  onSelectEntry,
  latestEntry,
  simClockActive,
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (simClockActive) return undefined;
    const timer = setInterval(() => setNowMs(Date.now()), 120);
    return () => clearInterval(timer);
  }, [simClockActive]);

  const decisions = latestEntry?.body?.shadowComparison?.decisions;
  const policy = latestEntry?.body?.policy;

  const fixedDetails = decisions?.fixedWindow?.details;
  const slidingDetails = decisions?.slidingWindow?.details;
  const tokenDetails = decisions?.tokenBucket?.details;

  let liveTokens = tokenDetails?.tokens ?? policy?.limit ?? 0;
  const capacity = tokenDetails?.capacity ?? policy?.limit ?? 5;
  if (!simClockActive && tokenDetails?.lastRefill && policy?.windowMs) {
    const elapsedSinceRefill = Math.max(0, nowMs - tokenDetails.lastRefill);
    const refillPerMs = capacity / policy.windowMs;
    liveTokens = Math.min(capacity, (tokenDetails.tokens ?? 0) + elapsedSinceRefill * refillPerMs);
  }
  const tokenPct = capacity > 0 ? Math.min(100, Math.max(0, (liveTokens / capacity) * 100)) : 0;

  let liveWeight = slidingDetails?.weight ?? 1;
  let liveEffective = slidingDetails?.effectiveCount ?? 0;
  if (!simClockActive && slidingDetails && policy?.windowMs) {
    const windowMs = policy.windowMs;
    const currentWk = Math.floor(nowMs / windowMs);
    if (currentWk === slidingDetails.windowKey) {
      const elapsed = nowMs - currentWk * windowMs;
      liveWeight = Math.max(0, 1 - elapsed / windowMs);
      liveEffective = slidingDetails.prevCount * liveWeight + slidingDetails.currCount;
    } else if (currentWk === slidingDetails.windowKey + 1) {
      const elapsed = nowMs - currentWk * windowMs;
      liveWeight = Math.max(0, 1 - elapsed / windowMs);
      liveEffective = slidingDetails.currCount * liveWeight;
    } else if (currentWk > slidingDetails.windowKey + 1) {
      liveWeight = 0;
      liveEffective = 0;
    }
  }
  const limit = policy?.limit ?? 5;
  const slidingPct = limit > 0 ? Math.min(100, (liveEffective / limit) * 100) : 0;
  const fixedPct = fixedDetails && limit > 0 ? Math.min(100, (fixedDetails.count / limit) * 100) : 0;

  return (
    <div className="space-y-4">
      <div className="divide-y divide-zinc-800/80 rounded-xl border border-zinc-800 bg-zinc-900/40">
        <div className="flex items-center justify-between px-4 py-3 text-xs">
          <span className="font-medium text-zinc-200">Live Telemetry</span>
          <span className="font-mono text-[11px] text-zinc-500">
            {policy ? `${policy.endpoint} · ${policy.tier}` : "idle"}
          </span>
        </div>

        {/* Token Bucket */}
        <div className="space-y-2 px-4 py-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">
              Token Bucket {policy?.algorithm === "tokenBucket" ? "· active" : ""}
            </span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {liveTokens.toFixed(2)} / {capacity}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className="h-full bg-zinc-100 transition-all duration-150"
              style={{ width: `${tokenPct}%` }}
            />
          </div>
        </div>

        {/* Sliding Window */}
        <div className="space-y-2 px-4 py-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">
              Sliding Counter {policy?.algorithm === "slidingWindow" ? "· active" : ""}
            </span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {liveEffective.toFixed(2)} / {limit}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full transition-all duration-150 ${
                liveEffective >= limit ? "bg-rose-500" : "bg-emerald-500"
              }`}
              style={{ width: `${slidingPct}%` }}
            />
          </div>
          {slidingDetails && (
            <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
              {slidingDetails.prevCount} × {liveWeight.toFixed(2)} + {slidingDetails.currCount}
            </p>
          )}
        </div>

        {/* Fixed Window */}
        <div className="space-y-2 px-4 py-3.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-zinc-300">
              Fixed Window {policy?.algorithm === "fixedWindow" ? "· active" : ""}
            </span>
            <span className="font-mono text-zinc-200 tabular-nums">
              {fixedDetails ? `${fixedDetails.count} / ${limit}` : `0 / ${limit}`}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
            <div
              className={`h-full transition-all duration-150 ${
                (fixedDetails?.count ?? 0) >= limit ? "bg-rose-500" : "bg-zinc-400"
              }`}
              style={{ width: `${fixedPct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Request Stream */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-4">
        <div className="mb-2.5 flex items-center justify-between text-xs">
          <span className="font-medium text-zinc-200">Stream</span>
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{history.length}</span>
        </div>

        {history.length === 0 ? (
          <p className="text-xs text-zinc-600">No requests yet.</p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {history.slice(0, 40).map((item) => {
              const selected = item.id === selectedId;
              const diverged = item.body?.shadowComparison?.diverged;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectEntry(item)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] tabular-nums transition ${
                    selected
                      ? "border-zinc-300 bg-zinc-800 text-white"
                      : "border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700"
                  }`}
                >
                  <span
                    className={
                      item.status === 200
                        ? "text-emerald-400"
                        : item.status === 429
                        ? "text-rose-400"
                        : "text-amber-400"
                    }
                  >
                    {item.status}
                  </span>
                  {diverged ? <span className="ml-1 text-amber-400">*</span> : null}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
