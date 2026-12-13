import { useState } from "react";
import { Copy, Check, ChevronDown, ChevronUp } from "lucide-react";

function decodeBase64UrlJson(segment) {
  if (!segment) return null;
  const padded = segment + "=".repeat((4 - (segment.length % 4)) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64);
  const bytes = Uint8Array.from(binary, (ch) => ch.charCodeAt(0));
  return JSON.parse(new TextDecoder().decode(bytes));
}

function decodeJwtParts(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  try {
    return {
      header: decodeBase64UrlJson(parts[0]),
      payload: decodeBase64UrlJson(parts[1]),
    };
  } catch {
    return null;
  }
}

export default function PersonaBar({
  personas = [],
  activePersonaId,
  activeToken,
  onSelectPersona,
  onMintCustomToken,
  minting = false,
}) {
  const [panel, setPanel] = useState(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [sub, setSub] = useState("stu_custom");
  const [tier, setTier] = useState("pro");
  const [org, setOrg] = useState("Placement Lab");

  const decoded = activeToken ? decodeJwtParts(activeToken) : null;
  const isNoToken = activePersonaId === "no-token" || !activeToken;

  async function handleCopyToken() {
    if (!activeToken || !navigator?.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeToken);
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 1400);
    } catch {
      setCopiedToken(false);
    }
  }

  function handleMintSubmit(e) {
    e.preventDefault();
    if (!sub.trim() || minting) return;
    onMintCustomToken?.({
      sub: sub.trim(),
      tier,
      org: org.trim() || "Custom",
    });
    setPanel(null);
  }

  return (
    <div className="border-b border-zinc-800/80 pb-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900/60 p-1">
          {personas.map((p) => {
            const active = activePersonaId === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onSelectPersona?.(p.id)}
                className={`flex items-center gap-2 rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  active
                    ? "bg-zinc-100 text-zinc-950"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <span>{p.label || p.name || p.sub}</span>
                <span
                  className={`font-mono text-[10px] uppercase ${
                    active ? "text-zinc-600" : "text-zinc-500"
                  }`}
                >
                  {p.tier}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onSelectPersona?.("no-token")}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
              activePersonaId === "no-token"
                ? "bg-rose-500/20 text-rose-300"
                : "text-zinc-500 hover:text-rose-300"
            }`}
          >
            No JWT
          </button>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setPanel((v) => (v === "mint" ? null : "mint"))}
            className={`rounded-md border px-2.5 py-1.5 text-xs transition ${
              panel === "mint"
                ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            + Custom JWT
          </button>
          <button
            type="button"
            onClick={() => setPanel((v) => (v === "inspect" ? null : "inspect"))}
            className={`inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-xs transition ${
              panel === "inspect"
                ? "border-zinc-600 bg-zinc-800 text-zinc-100"
                : "border-zinc-800 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200"
            }`}
          >
            <span>JWT</span>
            {panel === "inspect" ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
          </button>
        </div>
      </div>

      {panel === "inspect" && (
        <div className="mt-3 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5 text-xs">
          {isNoToken ? (
            <p className="font-mono text-rose-400">No Authorization header attached (returns 401).</p>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <code className="truncate font-mono text-zinc-300">Bearer {activeToken}</code>
                <button
                  type="button"
                  onClick={handleCopyToken}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-zinc-700 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-800"
                >
                  {copiedToken ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
                  <span>{copiedToken ? "Copied" : "Copy"}</span>
                </button>
              </div>
              {decoded && (
                <pre className="overflow-x-auto rounded border border-zinc-800 bg-zinc-950 p-2.5 font-mono text-[11px] text-zinc-300">
                  {JSON.stringify(decoded.payload, null, 2)}
                </pre>
              )}
            </div>
          )}
        </div>
      )}

      {panel === "mint" && (
        <form
          onSubmit={handleMintSubmit}
          className="mt-3 flex flex-wrap items-end gap-2.5 rounded-lg border border-zinc-800 bg-zinc-900/50 p-3.5"
        >
          <input
            aria-label="Subject"
            type="text"
            value={sub}
            onChange={(e) => setSub(e.target.value)}
            placeholder="stu_custom"
            required
            className="min-w-[140px] flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 font-mono text-xs text-zinc-100 outline-none focus:border-zinc-600"
          />
          <select
            aria-label="Tier"
            value={tier}
            onChange={(e) => setTier(e.target.value)}
            className="rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600"
          >
            <option value="free">free</option>
            <option value="pro">pro</option>
            <option value="campus">campus</option>
          </select>
          <input
            aria-label="Organization"
            type="text"
            value={org}
            onChange={(e) => setOrg(e.target.value)}
            placeholder="Org"
            className="min-w-[140px] flex-1 rounded-md border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-100 outline-none focus:border-zinc-600"
          />
          <button
            type="submit"
            disabled={minting || !sub.trim()}
            className="rounded-md bg-zinc-100 px-3 py-1.5 text-xs font-medium text-zinc-950 hover:bg-white disabled:opacity-50"
          >
            {minting ? "Minting..." : "Activate"}
          </button>
        </form>
      )}
    </div>
  );
}
