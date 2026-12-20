import { lazy, Suspense, useEffect, useState } from "react";
import { Moon, Sun, AudioLines } from "lucide-react";
import { checkHealth } from "./api";
import ObservatoryView, { AgentReplay } from "./components/ObservatoryView";
const BenchmarksView = lazy(() => import("./components/BenchmarksView"));

const THEME_STORAGE_KEY = "apirate-theme";

export default function App() {
  const [view, setView] = useState("demo");
  const [status, setStatus] = useState("CHECKING");
  const [theme, setTheme] = useState(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "light"
      ? "light"
      : "dark",
  );

  useEffect(() => {
    let active = true;
    const refresh = () => checkHealth()
      .then(() => active && setStatus("ONLINE"))
      .catch(() => active && setStatus("OFFLINE"));
    refresh();
    const timer = setInterval(refresh, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  function toggleTheme() {
    setTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      document.documentElement.classList.toggle("dark", next === "dark");
      document.documentElement.dataset.theme = next;
      try {
        localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // storage unavailable (e.g. private mode); theme still applies for this session
      }
      return next;
    });
  }

  const isDark = theme === "dark";

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/85 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex min-h-16 max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2 sm:px-6">
          <div className="contents sm:flex sm:items-center sm:gap-8">
            <span className="flex items-center gap-2 font-semibold tracking-tight"><AudioLines size={28} className="rounded-lg bg-emerald-400 p-1 text-zinc-950"/>ApiRate</span>
            <nav aria-label="Main" className="order-last flex w-full gap-1 sm:order-none sm:w-auto">
              {[["demo","Agent demo"],["lab","Lab"],["benchmarks","Benchmarks"]].map(([id,label]) =>
                <button key={id} aria-current={view === id ? "page" : undefined} onClick={() => {setView(id); window.scrollTo(0,0);}}
                  className="grow rounded-lg px-3 py-2 text-sm font-medium text-zinc-600 hover:bg-zinc-100 aria-[current=page]:bg-zinc-100 aria-[current=page]:text-zinc-950 dark:text-zinc-400 dark:hover:bg-zinc-800 dark:aria-[current=page]:bg-zinc-800 dark:aria-[current=page]:text-white">
                  {label}
                </button>)}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 font-mono text-[11px]">
              <span
                className={`h-2 w-2 rounded-full ${
                  status === "ONLINE"
                    ? "bg-emerald-500"
                    : status === "OFFLINE"
                      ? "bg-rose-500"
                      : "bg-amber-500"
                }`}
              />
              <span className="text-zinc-500 dark:text-zinc-400">{status}</span>
            </div>
            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-300 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
            >
              {isDark ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        <div hidden={view !== "demo"}><AgentReplay /></div>
        {view === "demo" ? null : view === "lab" ? (
          <ObservatoryView />
        ) : (
          <Suspense fallback={<p role="status">Loading benchmarks…</p>}>
            <BenchmarksView theme={theme} />
          </Suspense>
        )}
      </main>
    </div>
  );
}
