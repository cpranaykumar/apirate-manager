import { useCallback, useEffect, useRef, useState } from "react";
import { Play, Pause, RotateCcw, Send, ArrowRight, Cpu, Bot, ShieldCheck, Square, Check, FileCode2 } from "lucide-react";
import { sendCompletion, runParallelSimulation, resetGateway } from "../api";

const ALGORITHMS = [
  {
    slug: "token-bucket",
    key: "tokenBucket",
    label: "Token Bucket",
    summary: "Tokens refill continuously; idle GPU quota accumulates as burst headroom.",
    rule: "allow if tokens >= 1, subtract 1; refill by rate * dt up to capacity",
    accent: "blue",
  },
  {
    slug: "sliding-counter",
    key: "slidingWindow",
    label: "Sliding Window Counter",
    summary: "Weights previous window overlap by remaining time for O(1) seam protection.",
    rule: "est = prev * (1 - elapsed / W) + curr; allow if est < limit",
    accent: "cyan",
  },
  {
    slug: "fixed-window",
    key: "fixedWindow",
    label: "Fixed Window",
    summary: "Counts requests per discrete window and resets to 0 at every boundary.",
    rule: "allow if count_in_window < limit; reset count when floor(t / W) advances",
    accent: "emerald",
  },
  {
    slug: "sliding-log",
    key: "slidingWindowLog",
    label: "Sliding Window Log",
    summary: "Stores every accepted timestamp and evicts entries older than W seconds.",
    rule: "evict timestamps <= t - W; allow if active_log_size < limit",
    accent: "violet",
  },
];

const TIERS = [
  { apiKey: "sk-free-tier", tag: "FREE · 5/10s", limit: 5, windowSeconds: 10, refillRate: 0.5 },
  { apiKey: "sk-pro-tier", tag: "PRO · 20/10s", limit: 20, windowSeconds: 10, refillRate: 2 },
  { apiKey: "sk-ent-tier", tag: "ENT · 100/10s", limit: 100, windowSeconds: 10, refillRate: 10 },
];

const LLM_PROMPTS = [
  "Review the changed file for regressions.",
  "Generate a unit test for the new function.",
  "Summarize the pull request for the reviewer.",
];

const ACCENT_STYLES = {
  blue: {
    tab: "bg-blue-500 text-white",
    particle: "border-blue-400 bg-blue-500",
    vesselBorder: "border-blue-500/70",
    liquid: "bg-blue-500/25",
    tokenDot: "bg-blue-500",
    bar: "bg-blue-500",
    slotActive: "border-blue-500 bg-blue-500/25",
  },
  cyan: {
    tab: "bg-cyan-500 text-zinc-950",
    particle: "border-cyan-400 bg-cyan-500",
    vesselBorder: "border-cyan-500/70",
    liquid: "bg-cyan-500/25",
    tokenDot: "bg-cyan-500",
    bar: "bg-cyan-500",
    slotActive: "border-cyan-500 bg-cyan-500/25",
  },
  emerald: {
    tab: "bg-emerald-500 text-zinc-950",
    particle: "border-emerald-400 bg-emerald-500",
    vesselBorder: "border-emerald-500/70",
    liquid: "bg-emerald-500/25",
    tokenDot: "bg-emerald-500",
    bar: "bg-emerald-500",
    slotActive: "border-emerald-500 bg-emerald-500/25",
  },
  violet: {
    tab: "bg-violet-500 text-white",
    particle: "border-violet-400 bg-violet-500",
    vesselBorder: "border-violet-500/70",
    liquid: "bg-violet-500/25",
    tokenDot: "bg-violet-500",
    bar: "bg-violet-500",
    slotActive: "border-violet-500 bg-violet-500/25",
  },
};

function computeDecisionReason(algoKey, allowed, details) {
  if (algoKey === "tokenBucket") return allowed ? "token spent" : "bucket empty";
  if (algoKey === "fixedWindow") return allowed ? "inside window budget" : "window exhausted";
  if (algoKey === "slidingWindow") return allowed ? "inside sliding est" : "sliding est >= limit";
  if (algoKey === "slidingWindowLog") {
    return allowed ? "inside rolling budget" : `rolling full (${details?.activeLogSize ?? "?"})`;
  }
  return allowed ? "allowed" : "rejected";
}

function emptyAlgoStats() {
  return { generated: 0, accepted: 0, rejected: 0 };
}

function freshPerAlgoStats() {
  return Object.fromEntries(ALGORITHMS.map((a) => [a.key, emptyAlgoStats()]));
}

function AlgoLiveState({ algo, details, limit, windowSeconds, ratePerSec, simNowMs }) {
  const accent = ACCENT_STYLES[algo.accent];
  const windowMs = windowSeconds * 1000;
  const currentWindowKey = Math.floor(simNowMs / windowMs);
  const windowStartMs = currentWindowKey * windowMs;
  const elapsedInWindowMs = Math.max(0, simNowMs - windowStartMs);
  const windowElapsedPct = Math.min(100, (elapsedInWindowMs / windowMs) * 100);
  const slotCount = Math.min(limit, 12);

  if (algo.slug === "token-bucket") {
    const tbBase = details ? details.tokens : limit;
    const tbLastRefill = details?.lastRefill ?? simNowMs;
    const tbLiveTokens = Math.min(
      limit,
      tbBase + Math.max(0, simNowMs - tbLastRefill) * (ratePerSec / 1000),
    );
    const tbWholeTokens = Math.floor(tbLiveTokens);
    const tbHeightPct = Math.max(6, Math.min(100, (tbLiveTokens / Math.max(1, limit)) * 100));
    return (
      <div className="flex items-center gap-5 pt-1">
        <div
          className={`relative flex h-32 w-28 shrink-0 items-end overflow-hidden rounded-t-lg rounded-b-3xl border-2 bg-white dark:bg-zinc-950 p-2 ${accent.vesselBorder}`}
        >
          <div
            style={{ height: `${tbHeightPct}%` }}
            className={`absolute inset-x-0 bottom-0 transition-all duration-100 ${accent.liquid}`}
          />
          <div className="relative z-10 grid w-full grid-cols-4 content-end gap-1.5">
            {Array.from({ length: Math.min(tbWholeTokens, 16) }, (_, i) => (
              <div
                key={i}
                className={`h-3.5 w-3.5 rounded-full animate-token-pop ${accent.tokenDot}`}
              />
            ))}
          </div>
        </div>

        <div className="space-y-1.5 font-mono text-xs tabular-nums">
          <div className="text-zinc-700 dark:text-zinc-300">
            tokens:{" "}
            <strong className="text-zinc-900 dark:text-white">
              {tbLiveTokens.toFixed(2)} / {limit}
            </strong>
          </div>
          <div className="text-zinc-500 dark:text-zinc-400">refill: {ratePerSec}/s</div>
          <div className="text-zinc-500 dark:text-zinc-400">
            burst headroom: <strong className="text-zinc-800 dark:text-zinc-200">{tbWholeTokens}</strong>
          </div>
        </div>
      </div>
    );
  }

  if (algo.slug === "fixed-window") {
    const fwUsed = details && details.windowKey === currentWindowKey ? details.count : 0;
    return (
      <div className="space-y-3 pt-2">
        <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            style={{ width: `${windowElapsedPct}%` }}
            className={`h-full rounded-full ${accent.bar}`}
          />
        </div>
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: slotCount }, (_, i) => {
            const filledCount = Math.round((Math.min(fwUsed, limit) / limit) * slotCount);
            return (
              <div
                key={i}
                className={`h-9 rounded-lg border transition ${
                  i < filledCount ? accent.slotActive : "border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/50"
                }`}
              />
            );
          })}
        </div>
        <div className="flex justify-between font-mono text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
          <span>
            {fwUsed}/{limit} used in window
          </span>
          <span>reset {(windowSeconds - elapsedInWindowMs / 1000).toFixed(1)}s</span>
        </div>
      </div>
    );
  }

  if (algo.slug === "sliding-counter") {
    let swPrev = 0;
    let swCurr = 0;
    if (details) {
      if (details.windowKey === currentWindowKey) {
        swPrev = details.prevCount;
        swCurr = details.currCount;
      } else if (details.windowKey === currentWindowKey - 1) {
        swPrev = details.currCount;
        swCurr = 0;
      }
    }
    const swWeight = Math.max(0, 1 - elapsedInWindowMs / windowMs);
    const swEstimate = swPrev * swWeight + swCurr;
    return (
      <div className="space-y-3 pt-2">
        <div className="flex h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
          <div
            style={{
              width: `${Math.min(100, ((swPrev * swWeight) / limit) * 100)}%`,
              opacity: 0.3 + 0.7 * swWeight,
            }}
            className="h-full bg-cyan-400/60"
          />
          <div
            style={{ width: `${Math.min(100, (swCurr / limit) * 100)}%` }}
            className="h-full bg-cyan-500"
          />
        </div>
        <div
          className="grid gap-1.5"
          style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
        >
          {Array.from({ length: slotCount }, (_, i) => {
            const filledCount = Math.round(
              (Math.min(swEstimate, limit) / limit) * slotCount,
            );
            return (
              <div
                key={i}
                className={`h-9 rounded-lg border transition ${
                  i < filledCount ? accent.slotActive : "border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/50"
                }`}
              />
            );
          })}
        </div>
        <div className="font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums">
          ({swPrev} × {swWeight.toFixed(2)}) + {swCurr} = {swEstimate.toFixed(2)} / {limit}
        </div>
      </div>
    );
  }

  const logSnapTs = details?.timestamps || [];
  const logActiveTs = logSnapTs.filter((t) => simNowMs - t < windowMs);
  return (
    <div className="space-y-3 pt-2">
      <div className="h-3 w-full overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
        <div
          style={{
            width: `${Math.min(100, (logActiveTs.length / Math.max(1, limit)) * 100)}%`,
          }}
          className={`h-full rounded-full transition-all duration-100 ${accent.bar}`}
        />
      </div>
      <div
        className="grid gap-1.5"
        style={{ gridTemplateColumns: `repeat(${slotCount}, minmax(0, 1fr))` }}
      >
        {Array.from({ length: slotCount }, (_, i) => {
          const filledCount = Math.round(
            (Math.min(logActiveTs.length, limit) / limit) * slotCount,
          );
          return (
            <div
              key={i}
              className={`h-9 rounded-lg border transition ${
                i < filledCount ? accent.slotActive : "border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/50"
              }`}
            />
          );
        })}
      </div>
      <div className="flex justify-between font-mono text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">
        <span>
          {logActiveTs.length}/{limit} accepted in last {windowSeconds}s
        </span>
        <span>O(N) log</span>
      </div>
    </div>
  );
}

export function AgentReplay() {
  const [tier, setTier] = useState(TIERS[0]);
  const [interval, setIntervalSeconds] = useState("1");
  const [events, setEvents] = useState([]);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef(null);
  useEffect(() => () => controller.current?.abort(), []);
  const accepted = events.filter(e => e.ok).length;
  const blocked = events.length - accepted;
  const retries = events.filter(e => e.retry).length;

  function clear() {
    setEvents([]);
    setStatus("");
  }

  async function start() {
    const abort = new AbortController();
    controller.current = abort;
    clear();
    setBusy(true);
    try {
      const agentRunId = crypto.randomUUID();
      let t = 0;
      let file = 1;
      let retry = false;
      for (let attempt = 1; file <= 8 && attempt <= 24; attempt++) {
        setStatus(`Reviewing file ${file} of 8…`);
        const { ok, wireHeaders } = await sendCompletion({
          agentRunId, signal: abort.signal, apiKey: tier.apiKey,
          algorithm: "token-bucket", timestampMs: t * 1000,
          prompt: `Review changed file ${file} for regressions and suggest a test.`,
        });
        const hint = Number(wireHeaders["retry-after"]);
        const wait = interval === "auto" ? hint : Number(interval);
        const event = { file, retry, t, ok, attempt, hint, wait, remaining: wireHeaders["x-ratelimit-remaining"] };
        setEvents(prev => [...prev, event]);
        retry = !ok;
        if (ok) {
          file++;
        } else {
          setStatus(`File ${file} paused · retrying in ${wait}s · no GPU dispatched`);
          await new Promise(resolve => {
            const timer = setTimeout(resolve, wait * 1000);
            abort.signal.addEventListener("abort", () => { clearTimeout(timer); resolve(); }, { once: true });
          });
          abort.signal.throwIfAborted();
          t += wait;
        }
      }
      setStatus(file > 8 ? `Review complete · ${t}s spent waiting for quota` : "Attempt limit reached");
    } catch {
      setStatus(abort.signal.aborted ? "Agent stopped" : "Gateway unavailable. Check the connection and run again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mx-auto max-w-4xl py-4 sm:py-9">
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">AI agent rate limits</h1>
      <p className="mt-3 max-w-2xl text-[15px] leading-6 text-zinc-600 dark:text-zinc-400">
        A coding agent reviews eight files, one API call per file. Watch the gateway delay excess requests before they reach the simulated GPU.
      </p>
      <div className="mt-7 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <div className="grid items-end gap-4 p-5 sm:grid-cols-[1fr_1fr_auto] sm:p-6">
          <label className="grid gap-2 text-sm font-medium">Subscription tier
            <select disabled={busy} value={tier.apiKey} onChange={e => { clear(); setTier(TIERS.find(t => t.apiKey === e.target.value)); }}>
              {TIERS.map((t,i) => <option key={t.apiKey} value={t.apiKey}>{["Free","Pro","Enterprise"][i]} · {t.limit} calls / 10s</option>)}
            </select>
          </label>
          <label className="grid gap-2 text-sm font-medium">Retry policy
            <select disabled={busy} value={interval} onChange={e => { clear(); setIntervalSeconds(e.target.value); }}>
              {[1,2,5,10].map(n => <option key={n} value={n}>Every {n} second{n === 1 ? "" : "s"}</option>)}
              <option value="auto">Follow Retry-After</option>
            </select>
          </label>
          <button type="button" onClick={busy ? () => controller.current?.abort() : start}
            className="flex h-11 items-center justify-center gap-2 rounded-lg bg-emerald-700 px-6 text-sm font-semibold text-white hover:bg-emerald-800 dark:bg-emerald-400 dark:text-zinc-950 dark:hover:bg-emerald-300">
            {busy ? <Square size={15} fill="currentColor"/> : <Play size={15} fill="currentColor"/>}
            {busy ? "Stop review" : events.length ? "Run again" : "Run review"}
          </button>
        </div>
        <div className="agent-flow flex items-start justify-around border-y border-zinc-200 px-2 py-8 dark:border-zinc-800 sm:px-10 sm:py-10">
          {[[Bot,"Agent",events.length,"calls"],[ShieldCheck,"Gateway",blocked,"blocked"],[Cpu,"GPU",accepted,"admitted"]].map(([Icon,name,value,label],i) =>
            <div key={name} className="relative flex w-1/3 flex-col items-center gap-2">
              {i < 2 && <div aria-hidden="true" className="absolute left-[calc(50%+32px)] top-6 flex w-[calc(100%-64px)] items-center text-zinc-400 sm:top-7">
                <span className="h-px grow bg-current"/><ArrowRight size={15} className="-ml-2"/>
              </div>}
              <div className={`grid size-12 place-items-center rounded-2xl border shadow-sm sm:size-14 ${i===1 ? "border-emerald-400 bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" : "border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900"}`}>
                <Icon size={25} strokeWidth={1.7}/>
              </div>
              <span className="mt-1 text-sm font-semibold">{name}</span>
              <span className="text-xs tabular-nums text-zinc-600 sm:text-sm dark:text-zinc-400">{value} {label}</span>
            </div>)}
        </div>
        <div className="p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2 text-sm font-medium">
            <span className="flex items-center gap-2"><FileCode2 size={17}/>Code review</span>
            <span>{accepted} / 8 files</span>
          </div>
          <div className="my-3 flex gap-1.5" aria-hidden="true">
            {Array.from({length:8},(_,i) => <span key={i} className={`h-2 flex-1 rounded-full ${i<accepted ? "bg-emerald-500" : busy && i===accepted ? "bg-amber-400" : "bg-zinc-200 dark:bg-zinc-700"}`}/>)}
          </div>
          <p role="status" className="flex items-center gap-2 text-sm text-zinc-600 dark:text-zinc-400">
            {accepted===8 && <Check size={16} className="text-emerald-500"/>}
            {status || `Starts with ${tier.limit} calls. ${tier.refillRate < 1 ? "One call refills every 2 seconds." : tier.refillRate + " calls refill per second."}`}
          </p>
        </div>
      </div>
      {events.length > 0 && <details className="mt-4 rounded-xl border border-zinc-200 bg-white px-5 text-sm dark:border-zinc-800 dark:bg-zinc-900">
        <summary className="py-4 font-medium">Request log · {events.length} calls · {retries} retries</summary>
        <p className="break-all font-mono text-xs text-zinc-500">POST /api/v1/chat/completions</p>
        <ol className="my-3 max-h-52 overflow-auto font-mono text-xs">
          {[...events].reverse().map(e => <li key={e.attempt} className="flex flex-wrap gap-x-4 border-t border-zinc-200 py-2 dark:border-zinc-800">
            <span>+{e.t}s</span><span>File {e.file}{e.retry && " · retry"}</span>
            <span className={e.ok ? "text-emerald-700 dark:text-emerald-300" : "text-amber-700 dark:text-amber-300"}>{e.ok ? "200 → GPU" : "429 → blocked"}</span>
            <span>{e.ok ? e.remaining + " calls left" : "Retry-After " + e.hint + "s · agent waits " + e.wait + "s"}</span>
          </li>)}
        </ol>
      </details>}
    </section>
  );
}

export default function ObservatoryView() {
  const [running, setRunning] = useState(false);
  const [failure, setFailure] = useState("");
  const reportFailure = useCallback(() => {
    setRunning(false);
    setFailure("Gateway request failed. Check the connection and reset before continuing.");
  }, []);
  const [algoSlug, setAlgoSlug] = useState("all");
  const [apiKey, setApiKey] = useState("sk-free-tier");
  const [prompt, setPrompt] = useState(LLM_PROMPTS[0]);

  // Configurable simulator inputs
  const [limit, setLimit] = useState(5);
  const [ratePerSec, setRatePerSec] = useState(0.5);
  const [windowSeconds, setWindowSeconds] = useState(10);
  const [inputReqPerSec, setInputReqPerSec] = useState(6);
  const [pattern, setPattern] = useState("bursty");
  const [speed, setSpeed] = useState(1);
  // Live telemetry & animation state
  const [generated, setGenerated] = useState(0);
  const [accepted, setAccepted] = useState(0);
  const [rejected, setRejected] = useState(0);
  const [recentDecisions, setRecentDecisions] = useState([]);
  const [particles, setParticles] = useState([]);
  const [timelineEvents, setTimelineEvents] = useState([]);
  const [algoSnapshot, setAlgoSnapshot] = useState({});
  const [perAlgoStats, setPerAlgoStats] = useState(freshPerAlgoStats);
  const [latestHttp, setLatestHttp] = useState(null);

  const [simBaseMs, setSimBaseMs] = useState(() => Date.now());
  const simBaseRef = useRef(simBaseMs);
  const simElapsedRef = useRef(0);
  const lastFrameRef = useRef(0);
  const [simNowMs, setSimNowMs] = useState(() => simBaseMs);
  const [realNowMs, setRealNowMs] = useState(() => simBaseMs);
  const [simElapsedSec, setSimElapsedSec] = useState(0);

  const inFlightRef = useRef(false);
  const burstClusterRef = useRef(0);

  const isAll = algoSlug === "all";
  const activeAlgo = ALGORITHMS.find((a) => a.slug === algoSlug) || ALGORITHMS[0];
  const accent = ACCENT_STYLES[activeAlgo.accent];
  const hasActiveVisuals =
    running ||
    particles.length > 0 ||
    timelineEvents.length > 0 ||
    (algoSnapshot.tokenBucket && algoSnapshot.tokenBucket.tokens < limit);

  useEffect(() => {
    if (!hasActiveVisuals) return undefined;
    lastFrameRef.current = Date.now();
    let rafId;
    const tick = () => {
      const now = Date.now();
      const dt = now - lastFrameRef.current;
      lastFrameRef.current = now;
      simElapsedRef.current += dt * speed;
      const curSim = simBaseRef.current + simElapsedRef.current;
      setSimNowMs(curSim);
      setSimElapsedSec(simElapsedRef.current / 1000);
      setRealNowMs(now);

      setParticles((prev) =>
        prev.some((p) => now - p.createdAtReal > 650)
          ? prev.filter((p) => now - p.createdAtReal <= 650)
          : prev,
      );
      setTimelineEvents((prev) =>
        prev.some((e) => curSim - e.simTs > 10_500)
          ? prev.filter((e) => curSim - e.simTs <= 10_500)
          : prev,
      );
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [speed, hasActiveVisuals]);

  const recordOutcome = useCallback(
    (res, simTs) => {
      const allowed = res.ok;
      const activeParallel = res.body?.parallel?.[activeAlgo.key];
      const details = activeParallel?.details || res.body?.rate_limit?.details;

      setGenerated((g) => g + 1);
      if (allowed) setAccepted((a) => a + 1);
      else setRejected((r) => r + 1);

      setAlgoSnapshot((prev) => ({
        ...prev,
        [activeAlgo.key]: details,
        all: res.body?.parallel || prev.all,
      }));

      setPerAlgoStats((prev) => {
        const next = { ...prev };
        const parallel = res.body?.parallel;
        if (parallel) {
          for (const a of ALGORITHMS) {
            const v = parallel[a.key];
            if (!v) continue;
            const s = next[a.key] || emptyAlgoStats();
            next[a.key] = {
              generated: s.generated + 1,
              accepted: s.accepted + (v.allowed ? 1 : 0),
              rejected: s.rejected + (v.allowed ? 0 : 1),
            };
          }
        } else {
          const s = next[activeAlgo.key] || emptyAlgoStats();
          next[activeAlgo.key] = {
            generated: s.generated + 1,
            accepted: s.accepted + (allowed ? 1 : 0),
            rejected: s.rejected + (allowed ? 0 : 1),
          };
        }
        return next;
      });

      const reason = computeDecisionReason(activeAlgo.key, allowed, details);
      const eventId = res.body?.request_id || `${simTs}-${Math.random().toString(36).slice(2, 6)}`;

      setRecentDecisions((prev) => [{ id: eventId, reason, allowed, simTs }, ...prev].slice(0, 4));
      setParticles((prev) => [...prev, { id: eventId, createdAtReal: Date.now(), allowed }].slice(-24));
      setTimelineEvents((prev) =>
        [...prev.filter((e) => simTs - e.simTs <= 12_000), { id: eventId, simTs, allowed }].slice(-120),
      );
      setLatestHttp(res);
    },
    [activeAlgo.key],
  );

  const fireOneRequest = useCallback(
    async (explicitSimTs) => {
      const ts = Math.round(explicitSimTs ?? simBaseRef.current + simElapsedRef.current);
      const res = await sendCompletion({
        apiKey,
        algorithm: activeAlgo.slug,
        limit,
        windowSeconds,
        refillRatePerSec: ratePerSec,
        timestampMs: ts,
        prompt,
      });
      recordOutcome(res, res.body?.timestamp_ms ?? ts);
    },
    [apiKey, activeAlgo.slug, limit, windowSeconds, ratePerSec, prompt, recordOutcome],
  );

  const handleBurst = useCallback(
    async (count = 8) => {
      const baseTs = Math.round(simBaseRef.current + simElapsedRef.current);
      for (let i = 0; i < count; i++) {
        try {
          await fireOneRequest(baseTs + i * 15);
        } catch {
          reportFailure();
          break;
        }
        await new Promise((r) => setTimeout(r, 45));
      }
    },
    [fireOneRequest, reportFailure],
  );

  useEffect(() => {
    if (!running || pattern === "manual") return undefined;
    const baseIntervalMs = Math.max(45, Math.round(1000 / Math.max(1, inputReqPerSec) / speed));

    const timer = setInterval(async () => {
      if (inFlightRef.current) return;
      inFlightRef.current = true;
      try {
        if (pattern === "bursty") {
          if (burstClusterRef.current > 0) {
            burstClusterRef.current -= 1;
            await fireOneRequest();
          } else if (Math.random() < 0.35) {
            burstClusterRef.current = 2 + Math.floor(Math.random() * 3);
            await fireOneRequest();
          }
        } else if (pattern === "window-edge") {
          const curSim = simBaseRef.current + simElapsedRef.current;
          const sim = await runParallelSimulation({
            apiKey,
            mode: "boundary-seam",
            limit,
            windowSeconds,
            refillRatePerSec: ratePerSec,
            startTimestampMs: curSim,
          });
          simElapsedRef.current = sim.latest.timestampMs - simBaseRef.current;
          for (const req of sim.requests) {
            const p = req.parallel?.[activeAlgo.key];
            if (!p) continue;
            const allowed = p.allowed;
            setGenerated((g) => g + 1);
            if (allowed) setAccepted((a) => a + 1);
            else setRejected((r) => r + 1);
            setAlgoSnapshot((prev) => ({ ...prev, [activeAlgo.key]: p.details, all: req.parallel }));
            setPerAlgoStats((prev) => {
              const next = { ...prev };
              for (const a of ALGORITHMS) {
                const v = req.parallel?.[a.key];
                if (!v) continue;
                const s = next[a.key] || emptyAlgoStats();
                next[a.key] = {
                  generated: s.generated + 1,
                  accepted: s.accepted + (v.allowed ? 1 : 0),
                  rejected: s.rejected + (v.allowed ? 0 : 1),
                };
              }
              return next;
            });
            setRecentDecisions((prev) =>
              [
                {
                  id: `edge-${req.index}-${req.timestampMs}`,
                  reason: computeDecisionReason(activeAlgo.key, allowed, p.details),
                  allowed,
                  simTs: req.timestampMs,
                },
                ...prev,
              ].slice(0, 4),
            );
            setTimelineEvents((prev) =>
              [
                ...prev.filter((e) => req.timestampMs - e.simTs <= 12_000),
                { id: `edge-${req.index}-${req.timestampMs}`, simTs: req.timestampMs, allowed },
              ].slice(-120),
            );
          }
          setRunning(false);
        } else {
          await fireOneRequest();
        }
      } catch {
        reportFailure();
      } finally {
        inFlightRef.current = false;
      }
    }, baseIntervalMs);

    return () => clearInterval(timer);
  }, [
    running,
    pattern,
    inputReqPerSec,
    speed,
    fireOneRequest,
    reportFailure,
    apiKey,
    limit,
    windowSeconds,
    ratePerSec,
    activeAlgo.key,
  ]);

  const handleReset = useCallback(
    async (targetKey = apiKey) => {
      setRunning(false);
      setFailure("");
      await resetGateway(targetKey).catch(reportFailure);
      const now = Date.now();
      simBaseRef.current = now;
      simElapsedRef.current = 0;
      lastFrameRef.current = now;
      setSimBaseMs(now);
      setSimNowMs(now);
      setSimElapsedSec(0);
      setGenerated(0);
      setAccepted(0);
      setRejected(0);
      setRecentDecisions([]);
      setParticles([]);
      setTimelineEvents([]);
      setAlgoSnapshot({});
      setPerAlgoStats(freshPerAlgoStats());
      setLatestHttp(null);
    },
    [apiKey, reportFailure],
  );

  function handleSelectTier(t) {
    setApiKey(t.apiKey);
    setLimit(t.limit);
    setWindowSeconds(t.windowSeconds);
    setRatePerSec(t.refillRate);
    handleReset(t.apiKey);
  }

  function handleSelectAlgo(slug) {
    setAlgoSlug(slug);
    handleReset(apiKey);
  }

  // Derived visual state
  const acceptPct = generated > 0 ? Math.round((accepted / generated) * 100) : 100;

  const parallelVerdicts = algoSnapshot.all;

  return (
    <div className="space-y-4">
      {failure && <p role="alert" className="text-sm text-rose-600 dark:text-rose-300">{failure}</p>}
      {/* ALGORITHM + SUBSCRIPTION API KEY BAR */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-2">
        <div className="flex flex-wrap items-center gap-1" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={isAll}
            onClick={() => handleSelectAlgo("all")}
            className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
              isAll
                ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                : "text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 hover:text-zinc-900 dark:hover:text-zinc-100"
            }`}
          >
            All Algorithms
          </button>
          {ALGORITHMS.map((algo) => {
            const active = algo.slug === algoSlug;
            return (
              <button
                key={algo.slug}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => handleSelectAlgo(algo.slug)}
                className={`rounded-xl px-4 py-2 text-xs font-semibold transition ${
                  active
                    ? ACCENT_STYLES[algo.accent].tab
                    : "text-zinc-500 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 hover:text-zinc-900 dark:hover:text-zinc-100"
                }`}
              >
                {algo.label}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-1.5 pr-1">
          {TIERS.map((t) => (
            <button
              key={t.apiKey}
              type="button"
              onClick={() => handleSelectTier(t)}
              className={`rounded-lg border px-2.5 py-1 font-mono text-[11px] transition ${
                apiKey === t.apiKey
                  ? "border-zinc-400 bg-zinc-900 text-white dark:border-zinc-400 dark:bg-zinc-800"
                  : "border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-zinc-500 dark:text-zinc-400 hover:border-zinc-400 dark:hover:border-zinc-700"
              }`}
            >
              {t.apiKey} ({t.tag})
            </button>
          ))}
        </div>
      </div>

      {/* 2-COLUMN LLM GATEWAY PLAYGROUND */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        {/* LEFT CARD: LIVE VISUALIZER + LLM INFERENCE STREAM */}
        <section className="space-y-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 lg:col-span-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="max-w-md">
              <div className="flex items-center gap-2">
                <Cpu size={18} className="text-zinc-700 dark:text-zinc-300" />
                <h2 className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                  {isAll ? "All 4 algorithms" : activeAlgo.label} · llama-3.3-70b
                </h2>
              </div>
              <p className="mt-1 text-xs text-zinc-500 dark:text-zinc-400">
                {isAll
                  ? "Every request is evaluated by all four limiters in parallel — compare live verdicts, state, and counts per algorithm. Select a card to open its focused tab."
                  : activeAlgo.summary}
              </p>
            </div>

            {isAll ? (
              <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-3 py-2 text-center">
                <div className="text-[10px] font-medium tracking-wider text-zinc-500">
                  REQUESTS SENT
                </div>
                <div className="mt-0.5 font-mono text-lg font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                  {generated}
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-3 py-2 text-center">
                  <div className="text-[10px] font-medium tracking-wider text-zinc-500">GENERATED</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {generated}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-3 py-2 text-center">
                  <div className="text-[10px] font-medium tracking-wider text-zinc-500">ACCEPTED</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {accepted}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-3 py-2 text-center">
                  <div className="text-[10px] font-medium tracking-wider text-zinc-500">REJECTED</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-rose-600 dark:text-rose-400 tabular-nums">
                    {rejected}
                  </div>
                </div>
                <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-3 py-2 text-center">
                  <div className="text-[10px] font-medium tracking-wider text-zinc-500">ACCEPT</div>
                  <div className="mt-0.5 font-mono text-lg font-bold text-zinc-900 dark:text-zinc-100 tabular-nums">
                    {acceptPct}%
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* CLIENT -> GPU GATEWAY FLIGHT TRACK */}
          <div className="relative flex h-11 items-center rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 px-4">
            <span className="z-10 bg-transparent pr-2 font-mono text-xs text-zinc-500 dark:text-zinc-400">
              {apiKey}
            </span>
            <div className="relative mx-2 flex-1">
              <div className="h-px w-full bg-zinc-200 dark:bg-zinc-800" />
              {particles.map((p) => {
                const progress = Math.min(1, Math.max(0, (realNowMs - p.createdAtReal) / 600));
                const leftPct = 4 + progress * 92;
                const opacity = progress > 0.85 ? (1 - progress) / 0.15 : 1;
                return (
                  <div
                    key={p.id}
                    style={{
                      left: `${leftPct}%`,
                      opacity,
                      transform: `translate(-50%, -50%) scale(${progress > 0.8 ? 1.15 : 1})`,
                    }}
                    className={`absolute top-1/2 h-4 w-4 rounded-full border-2 ${
                      p.allowed ? accent.particle : "border-rose-400 bg-rose-500"
                    }`}
                  />
                );
              })}
            </div>
            <span className="z-10 bg-transparent pl-2 font-mono text-xs text-zinc-500 dark:text-zinc-400">
              gpu_gateway
            </span>
          </div>

          {/* COMPACT 4-ALGO PARALLEL VERDICT STRIP */}
          {parallelVerdicts && (
            <div className="grid grid-cols-4 gap-2">
              {ALGORITHMS.map((a) => {
                const v = parallelVerdicts[a.key];
                const isEnforced = a.slug === algoSlug;
                return (
                  <div
                    key={a.key}
                    className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 font-mono text-[11px] ${
                      isEnforced
                        ? "border-zinc-400 dark:border-zinc-600 bg-zinc-100 dark:bg-zinc-800/70"
                        : "border-zinc-200 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-950/60"
                    }`}
                  >
                    <span className="truncate text-zinc-500 dark:text-zinc-400">{a.label.split(" ")[0]}</span>
                    <span className={v?.allowed ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400"}>
                      {v?.allowed ? "200" : "429"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {isAll ? (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {ALGORITHMS.map((a) => {
                const v = algoSnapshot.all?.[a.key];
                const s = perAlgoStats[a.key] || emptyAlgoStats();
                const pct = s.generated > 0 ? Math.round((s.accepted / s.generated) * 100) : 100;
                return (
                  <div
                    key={a.key}
                    className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-4"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => handleSelectAlgo(a.slug)}
                        title={`Open the ${a.label} tab`}
                        className="flex items-center gap-2 text-left"
                      >
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${ACCENT_STYLES[a.accent].tokenDot}`}
                        />
                        <span className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{a.label}</span>
                      </button>
                      <span
                        className={`rounded px-2 py-0.5 font-mono text-[11px] font-semibold ${
                          !v
                            ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400"
                            : v.allowed
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {v ? (v.allowed ? "200" : "429") : "—"}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-500 dark:text-zinc-400">{a.summary}</p>
                    <AlgoLiveState
                      algo={a}
                      details={v?.details ?? algoSnapshot[a.key]}
                      limit={limit}
                      windowSeconds={windowSeconds}
                      ratePerSec={ratePerSec}
                      simNowMs={simNowMs}
                    />
                    <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-zinc-200 dark:border-zinc-800/80 pt-2 font-mono text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
                      <span>
                        generated <strong className="text-zinc-900 dark:text-zinc-100">{s.generated}</strong>
                      </span>
                      <span>
                        accepted <strong className="text-emerald-600 dark:text-emerald-400">{s.accepted}</strong>
                      </span>
                      <span>
                        rejected <strong className="text-rose-600 dark:text-rose-400">{s.rejected}</strong>
                      </span>
                      <span>accept {pct}%</span>
                    </div>
                    <div className="font-mono text-[11px] text-zinc-500">{a.rule}</div>
                  </div>
                );
              })}
            </div>
          ) : (
            <>
              {/* MIDDLE ROW: LIVE STATE + RECENT DECISIONS */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-4">
              <div className="flex items-center justify-between">
                <div>
                  <div className="text-[11px] text-zinc-500">live state</div>
                  <div className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{activeAlgo.label}</div>
                </div>
                <span className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-200 dark:bg-zinc-900 px-2.5 py-1 font-mono text-xs text-zinc-700 dark:text-zinc-300 tabular-nums">
                  t = {simElapsedSec.toFixed(1)}s
                </span>
              </div>

              <AlgoLiveState
                algo={activeAlgo}
                details={algoSnapshot[activeAlgo.key]}
                limit={limit}
                windowSeconds={windowSeconds}
                ratePerSec={ratePerSec}
                simNowMs={simNowMs}
              />


            </div>

            <div className="space-y-2.5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-4">
              <div className="text-xs font-semibold text-zinc-800 dark:text-zinc-200">
                Why the last decisions happened
              </div>
              {recentDecisions.length === 0 ? (
                <div className="py-10 text-center text-xs text-zinc-600">
                  Press Run, Send 1, or Burst 8
                </div>
              ) : (
                <div className="space-y-2">
                  {recentDecisions.map((d) => (
                    <div
                      key={d.id}
                      className="flex items-center justify-between rounded-xl border border-zinc-200 dark:border-zinc-800/80 bg-zinc-50 dark:bg-zinc-900/60 px-3 py-2 text-xs"
                    >
                      <span className="font-mono text-zinc-700 dark:text-zinc-300">{d.reason}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-mono text-[11px] font-medium ${
                          d.allowed
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                        }`}
                      >
                        {d.allowed ? "allowed" : "rejected"}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

            </>
          )}

          {/* BOTTOM 10-SECOND SIMULATED TIMELINE */}
          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/60 p-3.5">
            <div className="mb-2 flex items-center justify-between text-xs text-zinc-500 dark:text-zinc-400">
              <span>last 10 simulated seconds</span>
              <span className="font-mono tabular-nums">{simElapsedSec.toFixed(1)}s</span>
            </div>

            <div className="relative h-10 w-full overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/60">
              {[-8, -6, -4, -2].map((sec) => (
                <div
                  key={sec}
                  style={{ left: `${((10 + sec) / 10) * 100}%` }}
                  className="absolute inset-y-0 border-l border-zinc-200 dark:border-zinc-800/80"
                />
              ))}
              {timelineEvents.map((ev) => {
                const ageMs = simNowMs - ev.simTs;
                if (ageMs < 0 || ageMs > 10_000) return null;
                const leftPct = ((10_000 - ageMs) / 10_000) * 100;
                return (
                  <div
                    key={ev.id}
                    style={{ left: `${leftPct}%` }}
                    className={`absolute top-2 bottom-2 w-1.5 -translate-x-1/2 rounded-full ${
                      ev.allowed ? "bg-emerald-500" : "bg-rose-500"
                    }`}
                  />
                );
              })}
            </div>

            <div className="mt-1 flex justify-between font-mono text-[10px] text-zinc-500">
              <span>-10s</span>
              <span>-8s</span>
              <span>-6s</span>
              <span>-4s</span>
              <span>-2s</span>
              <span>-0s</span>
            </div>
          </div>

          {/* LIVE LLM GATEWAY RESPONSE + WIRE HEADERS */}
          <div className="space-y-2 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/80 px-4 py-3 font-mono text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span
                  className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                    !latestHttp
                      ? "bg-zinc-200 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400"
                      : latestHttp.status === 200
                      ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                      : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                  }`}
                >
                  {latestHttp ? `HTTP ${latestHttp.status}` : "READY"}
                </span>
                <span className="text-zinc-700 dark:text-zinc-300">
                  {latestHttp?.body?.choices?.[0]?.message?.content ||
                    latestHttp?.body?.error?.message ||
                    "POST /api/v1/chat/completions"}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-4 border-t border-zinc-200 dark:border-zinc-800/80 pt-2 text-[11px] text-zinc-500 dark:text-zinc-400 tabular-nums">
              <span>X-RateLimit-Limit: {latestHttp?.wireHeaders?.["x-ratelimit-limit"] ?? limit}</span>
              <span>
                X-RateLimit-Remaining: {latestHttp?.wireHeaders?.["x-ratelimit-remaining"] ?? "—"}
              </span>
              <span>
                X-RateLimit-Reset: {latestHttp?.wireHeaders?.["x-ratelimit-reset"] ?? "—"}
              </span>
              {latestHttp?.wireHeaders?.["retry-after"] && (
                <span className="text-rose-600 dark:text-rose-400">
                  Retry-After: {latestHttp.wireHeaders["retry-after"]}s
                </span>
              )}
            </div>
          </div>
        </section>

        {/* RIGHT CARD: TRAFFIC CONSOLE */}
        <aside className="space-y-4 rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/70 p-5 lg:col-span-4">
          <div>
            <h3 className="text-base font-bold text-zinc-900 dark:text-zinc-100">Traffic console</h3>
            <p className="mt-0.5 text-xs text-zinc-500 dark:text-zinc-400">
              Send an agent prompt or simulate a burst of completion requests.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setRunning((r) => !r)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-xs font-semibold text-zinc-950 transition hover:bg-emerald-400"
            >
              {running ? <Pause size={14} /> : <Play size={14} />}
              <span>{running ? "Pause" : "Run"}</span>
            </button>

            <button
              type="button"
              onClick={() => handleReset(apiKey)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <RotateCcw size={14} />
              <span>Reset</span>
            </button>

            <button
              type="button"
              onClick={() => fireOneRequest().catch(reportFailure)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <Send size={13} />
              <span>Send 1</span>
            </button>

            <button
              type="button"
              onClick={() => handleBurst(8)}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-zinc-300 dark:border-zinc-700 bg-white dark:bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-800 dark:text-zinc-200 transition hover:bg-zinc-100 dark:hover:bg-zinc-800"
            >
              <ArrowRight size={13} />
              <span>Burst 8</span>
            </button>
          </div>

          {/* LLM Inference Prompt */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-zinc-500 dark:text-zinc-400">inference prompt</label>
            <div className="flex flex-wrap gap-1">
              {LLM_PROMPTS.map((p, i) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setPrompt(p)}
                  className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                    prompt === p
                      ? "border-zinc-400 dark:border-zinc-500 bg-zinc-200 dark:bg-zinc-800 text-zinc-900 dark:text-zinc-100"
                      : "border-zinc-200 dark:border-zinc-800 text-zinc-500 hover:text-zinc-700 dark:hover:text-zinc-300"
                  }`}
                >
                  Preset {i + 1}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
            />
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">traffic pattern</label>
              <select
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              >
                <option value="bursty">bursty (random spikes)</option>
                <option value="steady">steady</option>
                <option value="window-edge">window-edge attack</option>
                <option value="manual">manual only</option>
              </select>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">simulation speed</label>
              <select
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              >
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">capacity / limit</label>
              <input
                type="number"
                min="1"
                max="100"
                value={limit}
                onChange={(e) => setLimit(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">rate / second</label>
              <input
                type="number"
                min="0.2"
                max="50"
                step="0.2"
                value={ratePerSec}
                onChange={(e) => setRatePerSec(Math.max(0.2, Number(e.target.value) || 0.2))}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">window seconds</label>
              <input
                type="number"
                min="2"
                max="60"
                value={windowSeconds}
                onChange={(e) => setWindowSeconds(Math.max(2, Number(e.target.value) || 2))}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-zinc-500 dark:text-zinc-400">input req / second</label>
              <input
                type="number"
                min="1"
                max="25"
                value={inputReqPerSec}
                onChange={(e) => setInputReqPerSec(Math.max(1, Number(e.target.value) || 1))}
                className="w-full rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 px-3 py-2 font-mono text-xs text-zinc-900 dark:text-zinc-100 outline-none focus:border-zinc-400 dark:focus:border-zinc-600"
              />
            </div>
          </div>

          <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-950/70 p-3 text-xs text-zinc-500 dark:text-zinc-400">
            <strong className="text-zinc-800 dark:text-zinc-200">Rule:</strong>{" "}
            <span className="font-mono text-[11px]">
              {isAll
                ? "all four limiters evaluate every request in parallel; compare the per-algorithm verdicts"
                : activeAlgo.rule}
            </span>
          </div>
        </aside>
      </div>
    </div>
  );
}
