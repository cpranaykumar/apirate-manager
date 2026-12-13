import { useState } from "react";
import { RotateCcw, Trash2, Save } from "lucide-react";

const ALGORITHMS = [
  { value: "fixedWindow", label: "Fixed Window" },
  { value: "slidingWindow", label: "Sliding Window" },
  { value: "tokenBucket", label: "Token Bucket" },
];

const TIERS = ["free", "pro", "campus"];

function EndpointPolicyRow({ ep, busy, onSaveRow }) {
  const [algorithm, setAlgorithm] = useState(ep.algorithm || "slidingWindow");
  const [windowSeconds, setWindowSeconds] = useState(ep.windowSeconds ?? 10);
  const [limits, setLimits] = useState({
    free: ep.limits?.free ?? 1,
    pro: ep.limits?.pro ?? 5,
    campus: ep.limits?.campus ?? 20,
  });

  const dirty =
    algorithm !== ep.algorithm ||
    Number(windowSeconds) !== Number(ep.windowSeconds) ||
    TIERS.some((t) => Number(limits[t]) !== Number(ep.limits?.[t]));

  function handleSave(e) {
    e.preventDefault();
    onSaveRow?.({
      endpoint: ep.endpoint,
      algorithm,
      windowSeconds: Number(windowSeconds),
      limits: {
        free: Number(limits.free),
        pro: Number(limits.pro),
        campus: Number(limits.campus),
      },
    });
  }

  return (
    <tr className="border-b border-zinc-800/70 transition hover:bg-zinc-900/60">
      <td className="px-4 py-3.5">
        <div className="text-xs font-medium text-zinc-100">{ep.label}</div>
        <div className="mt-0.5 font-mono text-[11px] text-zinc-500">{ep.endpoint}</div>
      </td>

      <td className="px-4 py-3.5">
        <select
          aria-label={`Algorithm for ${ep.label}`}
          value={algorithm}
          disabled={busy}
          onChange={(e) => setAlgorithm(e.target.value)}
          className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-zinc-600"
        >
          {ALGORITHMS.map((alg) => (
            <option key={alg.value} value={alg.value}>
              {alg.label}
            </option>
          ))}
        </select>
      </td>

      <td className="px-4 py-3.5">
        <div className="flex items-center gap-1">
          <input
            aria-label={`Window seconds for ${ep.label}`}
            type="number"
            min="1"
            max="3600"
            value={windowSeconds}
            disabled={busy}
            onChange={(e) => setWindowSeconds(e.target.value)}
            className="w-16 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600 tabular-nums"
          />
          <span className="text-xs text-zinc-500">s</span>
        </div>
      </td>

      {TIERS.map((tier) => (
        <td key={tier} className="px-4 py-3.5">
          <input
            aria-label={`${tier} limit for ${ep.label}`}
            type="number"
            min="1"
            max="100000"
            value={limits[tier]}
            disabled={busy}
            onChange={(e) =>
              setLimits((prev) => ({
                ...prev,
                [tier]: e.target.value,
              }))
            }
            className="w-16 rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600 tabular-nums"
          />
        </td>
      ))}

      <td className="px-4 py-3.5 text-right">
        <button
          type="button"
          disabled={busy || !dirty}
          onClick={handleSave}
          className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition ${
            dirty
              ? "bg-zinc-100 text-zinc-950 hover:bg-white"
              : "border border-zinc-800 text-zinc-600"
          } disabled:cursor-not-allowed`}
        >
          <Save size={12} />
          <span>{dirty ? "Save" : "Saved"}</span>
        </button>
      </td>
    </tr>
  );
}

export default function AdminPolicyStudio({
  policiesData,
  onSaveEndpointPolicy,
  onResetPolicies,
  onResetCounters,
  busy = false,
  statusMessage = null,
}) {
  const endpoints = policiesData?.endpoints || [];

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-zinc-400">
          {statusMessage?.text ? (
            <span className={statusMessage.type === "error" ? "text-rose-400" : "text-emerald-400"}>
              {statusMessage.text}
            </span>
          ) : (
            <span>Per-endpoint quotas (active immediately on next request)</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => onResetPolicies?.()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-700 hover:text-white disabled:opacity-50"
          >
            <RotateCcw size={12} />
            <span>Defaults</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => onResetCounters?.()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs text-zinc-300 transition hover:border-rose-500/40 hover:text-rose-300 disabled:opacity-50"
          >
            <Trash2 size={12} />
            <span>Reset Quotas</span>
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-zinc-800 bg-zinc-900/40">
        <table className="w-full min-w-[740px] text-left text-xs">
          <thead>
            <tr className="border-b border-zinc-800 text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              <th className="px-4 py-3">Endpoint</th>
              <th className="px-4 py-3">Algorithm</th>
              <th className="px-4 py-3">Window</th>
              <th className="px-4 py-3">Free</th>
              <th className="px-4 py-3">Pro</th>
              <th className="px-4 py-3">Campus</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody>
            {endpoints.map((ep) => (
              <EndpointPolicyRow
                key={`${ep.endpoint}-${ep.algorithm}-${ep.windowSeconds}-${ep.limits?.free}-${ep.limits?.pro}-${ep.limits?.campus}`}
                ep={ep}
                busy={busy}
                onSaveRow={onSaveEndpointPolicy}
              />
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
