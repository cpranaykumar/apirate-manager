import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { checkHealth } from "./api";
import ObservatoryView from "./components/ObservatoryView";
import BenchmarksView from "./components/BenchmarksView";

const THEME_STORAGE_KEY = "apirate-theme";

export default function App() {
  const [view, setView] = useState("observatory");
  const [status, setStatus] = useState("CHECKING");
  const [theme, setTheme] = useState(() =>
    typeof document !== "undefined" && document.documentElement.dataset.theme === "light"
      ? "light"
      : "dark",
  );

  useEffect(() => {
    let active = true;
    checkHealth()
      .then(() => active && setStatus("ONLINE"))
      .catch(() => active && setStatus("OFFLINE"));
    return () => {
      active = false;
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
    <div className="min-h-screen bg-zinc-100 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <header className="sticky top-0 z-30 border-b border-zinc-200 bg-white/85 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="mx-auto flex h-13 max-w-7xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <span className="font-mono text-xs font-bold tracking-wider text-zinc-900 dark:text-zinc-100">
              ApiRateManager
            </span>
            <nav className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setView("observatory")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  view === "observatory"
                    ? "bg-zinc-900 text-white dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Simulator
              </button>
              <button
                type="button"
                onClick={() => setView("benchmarks")}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  view === "benchmarks"
                    ? "bg-zinc-900 text-white dark:bg-zinc-800 dark:text-white"
                    : "text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
                }`}
              >
                Benchmarks
              </button>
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
        {view === "observatory" ? (
          <ObservatoryView />
        ) : (
          <BenchmarksView theme={theme} />
        )}
      </main>
    </div>
  );
}
