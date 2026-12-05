"use client";

import { useEffect, useState } from "react";

type Theme = "light" | "dark" | "system";
const KEY = "cl-theme";

/** Runs in <head> before the page draws, so the chosen theme never flashes. */
export const THEME_SCRIPT = `(function(){try{var t=localStorage.getItem("${KEY}");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t;}catch(e){}})();`;

export default function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => {
    try { const t = localStorage.getItem(KEY); if (t === "light" || t === "dark") setTheme(t); } catch { /* storage blocked: stay on system */ }
  }, []);

  function choose(t: Theme) {
    setTheme(t);
    if (t === "system") delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = t;
    try { if (t === "system") localStorage.removeItem(KEY); else localStorage.setItem(KEY, t); } catch { /* not remembered */ }
  }

  const opts: { id: Theme; label: string; icon: React.ReactNode }[] = [
    { id: "light", label: "Light", icon: <><circle cx="8" cy="8" r="2.8" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1" /></> },
    { id: "dark", label: "Dark", icon: <path d="M13 9.5A5.5 5.5 0 0 1 6.5 3a5.5 5.5 0 1 0 6.5 6.5Z" /> },
    { id: "system", label: "System", icon: <><rect x="2" y="3" width="12" height="8" rx="1" /><path d="M6 14h4M8 11v3" /></> },
  ];
  return (
    <div role="radiogroup" aria-label="Theme" className="flex items-center rounded-md border border-line bg-surface p-0.5">
      {opts.map((o) => (
        <button key={o.id} type="button" role="radio" aria-checked={theme === o.id} title={o.label} aria-label={o.label} onClick={() => choose(o.id)}
          className={`grid h-6 w-7 place-items-center rounded ${theme === o.id ? "bg-accent-soft text-accent" : "text-muted hover:text-ink"}`}>
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{o.icon}</svg>
        </button>
      ))}
    </div>
  );
}
