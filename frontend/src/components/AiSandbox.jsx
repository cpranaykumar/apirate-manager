import { useState, useEffect } from "react";
import { Send, Zap, Flame, Copy, Check } from "lucide-react";

const ALGORITHMS = [
  { key: "fixedWindow", label: "Fixed" },
  { key: "slidingWindow", label: "Sliding" },
  { key: "tokenBucket", label: "Token" },
];

function RetryCountdown({ initialSeconds }) {
  const safeInitial = Math.max(0, Math.ceil(Number(initialSeconds) || 0));
  const [secondsLeft, setSecondsLeft] = useState(safeInitial);

  useEffect(() => {
    if (safeInitial <= 0) return undefined;
    const timer = setInterval(() => {
      setSecondsLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [safeInitial]);

  return (
    <span className="font-mono text-xs text-zinc-300 tabular-nums">
      {secondsLeft > 0 ? `retry in ${secondsLeft}s` : "ready"}
    </span>
  );
}

export default function AiSandbox({
  endpoints = [],
  selectedEndpoint,
  onSelectEndpoint,
  onQuickSwitchAlgorithm,
  presets = [],
  prompt = "",
  onChangePrompt,
  activeTier,
  activeToken,
  apiBaseUrl = "http://localhost:5000",
  onSendOne,
  onSendBurst,
  onBoundaryAttack,
  sending = false,
  latestResponse = null,
}) {
  const [copiedCurl, setCopiedCurl] = useState(false);

  const activeEp = endpoints.find((e) => e.endpoint === selectedEndpoint) || endpoints[0];
  const filteredPresets = presets.filter((p) => p.endpoint === selectedEndpoint);

  function buildCurlCommand() {
    const payloadJson = JSON.stringify({ prompt: prompt || "" }).replace(/'/g, "'\\''");
    const authSegment = activeToken ? ` -H "Authorization: Bearer ${activeToken}"` : "";
    return `curl -i -X POST ${apiBaseUrl}${selectedEndpoint}${authSegment} -H "Content-Type: application/json" -d '${payloadJson}'`;
  }

  async function handleCopyCurl() {
    if (!navigator?.clipboard) return;
    try {
      await navigator.clipboard.writeText(buildCurlCommand());
      setCopiedCurl(true);
      setTimeout(() => setCopiedCurl(false), 1400);
    } catch {
      setCopiedCurl(false);
    }
  }

  const status = latestResponse?.status ?? latestResponse?.body?.status;
  const body = latestResponse?.body ?? latestResponse;
  const ai = body?.aiResponse;
  const retryAfterSeconds =
    Number(
      body?.retryAfterSeconds ??
        latestResponse?.wireHeaders?.["retry-after"] ??
        latestResponse?.wireHeaders?.["x-ratelimit-reset-after"],
    ) || 0;

  return (
    <section className="space-y-4 rounded-xl border border-zinc-800 bg-zinc-900/40 p-5">
      {/* Endpoint Tabs + Live Algorithm Selector */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup">
          {endpoints.map((ep) => {
            const active = ep.endpoint === selectedEndpoint;
            const activeLimit = activeTier ? ep.limits?.[activeTier] : undefined;
            return (
              <button
                key={ep.endpoint}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onSelectEndpoint?.(ep.endpoint)}
                className={`rounded-lg border px-3.5 py-2.5 text-left transition ${
                  active
                    ? "border-zinc-500 bg-zinc-800/80"
                    : "border-zinc-800/90 bg-zinc-950/60 hover:border-zinc-700"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-zinc-100">{ep.label}</span>
                  <span className="font-mono text-xs text-zinc-300 tabular-nums">
                    {activeLimit !== undefined ? `${activeLimit}/${ep.windowSeconds}s` : "401"}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                  {ep.endpoint}
                </div>
              </button>
            );
          })}
        </div>

        {activeEp && (
          <div className="flex items-center rounded-lg border border-zinc-800 bg-zinc-950 p-1">
            {ALGORITHMS.map((algo) => {
              const current = activeEp.algorithm === algo.key;
              return (
                <button
                  key={algo.key}
                  type="button"
                  disabled={sending}
                  onClick={() => onQuickSwitchAlgorithm?.(activeEp.endpoint, algo.key)}
                  className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${
                    current
                      ? "bg-zinc-100 text-zinc-950"
                      : "text-zinc-400 hover:text-zinc-100"
                  }`}
                >
                  {algo.label}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Prompt Input */}
      <div className="space-y-2">
        {filteredPresets.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {filteredPresets.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => onChangePrompt?.(preset.prompt)}
                className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                  prompt === preset.prompt
                    ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                    : "border-zinc-800/80 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
                }`}
              >
                {preset.title}
              </button>
            ))}
          </div>
        )}

        <textarea
          aria-label="Prompt"
          rows={2}
          value={prompt}
          onChange={(e) => onChangePrompt?.(e.target.value)}
          placeholder="Prompt..."
          className="w-full resize-none rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-sm text-zinc-100 placeholder-zinc-600 outline-none focus:border-zinc-600"
        />
      </div>

      {/* Actions */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => onSendOne?.()}
          disabled={sending}
          className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-medium text-zinc-950 transition hover:bg-white disabled:opacity-50"
        >
          <Send size={13} />
          <span>{sending ? "Sending..." : "Send"}</span>
        </button>

        <button
          type="button"
          onClick={() => onSendBurst?.(5)}
          disabled={sending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
        >
          <Zap size={13} />
          <span>Burst 5×</span>
        </button>

        <button
          type="button"
          onClick={() => onBoundaryAttack?.()}
          disabled={sending}
          className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
        >
          <Flame size={13} />
          <span>Boundary Attack</span>
        </button>

        <button
          type="button"
          onClick={handleCopyCurl}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-2 text-xs text-zinc-400 transition hover:border-zinc-700 hover:text-zinc-200"
        >
          {copiedCurl ? <Check size={13} className="text-emerald-400" /> : <Copy size={13} />}
          <span>{copiedCurl ? "Copied" : "curl"}</span>
        </button>
      </div>

      {/* Response Output */}
      {latestResponse && (
        <div className="rounded-lg border border-zinc-800 bg-zinc-950 p-3.5">
          <div className="flex items-center justify-between gap-2 border-b border-zinc-800/80 pb-2">
            <span
              className={`font-mono text-xs font-semibold ${
                status === 200
                  ? "text-emerald-400"
                  : status === 429
                  ? "text-rose-400"
                  : "text-amber-400"
              }`}
            >
              HTTP {status}
            </span>
            {status === 200 && ai && (
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                {ai.latencyMs}ms · rem {latestResponse.wireHeaders?.["x-ratelimit-remaining"] ?? "—"}
              </span>
            )}
            {status === 429 && (
              <RetryCountdown
                key={`${latestResponse.id ?? "429"}-${retryAfterSeconds}`}
                initialSeconds={retryAfterSeconds}
              />
            )}
          </div>

          {status === 200 && ai && (
            <p className="mt-2.5 text-sm leading-relaxed text-zinc-200">
              {ai.hint || ai.interviewerQuestion || ai.rewrittenBullet}
            </p>
          )}
          {status === 429 && (
            <p className="mt-2.5 text-xs text-zinc-300">{body?.upgradeHint || body?.error}</p>
          )}
          {status === 401 && (
            <p className="mt-2.5 text-xs text-zinc-300">{body?.error || "Unauthorized"}</p>
          )}
        </div>
      )}
    </section>
  );
}
