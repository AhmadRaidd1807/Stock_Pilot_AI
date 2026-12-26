import { useSyncExternalStore } from "react";
// Semua tombol tema membaca class <html> yang sama, jadi selalu sinkron.
const subscribe = (changed: () => void) => {
  const observer = new MutationObserver(changed);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  return () => observer.disconnect();
};

export default function ThemeToggle({ className = "", compact = false }: { className?: string; compact?: boolean }) {
  const dark = useSyncExternalStore(subscribe, () => document.documentElement.classList.contains("dark"));
  function toggle() {
    const next = !dark;
    const root = document.documentElement;
    root.classList.add("theme-fade");
    root.classList.toggle("dark", next);
    window.setTimeout(() => root.classList.remove("theme-fade"), 450);
    try { localStorage.setItem("theme", next ? "dark" : "light"); } catch { /* abaikan */ }
  }
  return (
    <button type="button" onClick={toggle} aria-label={dark ? "Mode terang" : "Mode gelap"} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${className}`}>
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d={dark ? "M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5" : "M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"} />
      </svg>
      <span className={compact ? "hidden sm:inline" : ""}>{dark ? "Mode terang" : "Mode gelap"}</span>
    </button>
  );
}