import { useTheme } from "../lib/theme";

const Sun = () => (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/></svg>
);
const Moon = () => (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 14.5A8.5 8.5 0 1 1 9.5 3a7 7 0 1 0 11.5 11.5z"/></svg>
);

export default function ThemeToggle() {
  const { theme, toggle } = useTheme();
  const dark = theme === "dark";
  return (
    <button type="button" onClick={toggle} role="switch" aria-checked={dark} aria-label={dark ? "Matikan mode gelap" : "Aktifkan mode gelap"}
      className={`group relative inline-flex h-8 w-[3.75rem] shrink-0 cursor-pointer items-center rounded-full border p-0.5 transition-all duration-500 ease-out active:scale-95 ${dark ? "border-teal/50 bg-teal/25 shadow-[inset_0_2px_6px_rgba(0,0,0,.2)]" : "border-line bg-ink/10 shadow-[inset_0_2px_6px_rgba(0,0,0,.06)] hover:bg-ink/15"}`}>
      <span className={`inline-grid size-6 place-items-center rounded-full bg-surface text-ink shadow-md ring-1 ring-black/5 transition-all duration-500 ease-[cubic-bezier(.34,1.56,.64,1)] ${dark ? "translate-x-[1.85rem]" : "translate-x-0"}`}>
        <span key={dark ? "moon" : "sun"} className="toggle-icon text-teal">
          {dark ? <Moon /> : <Sun />}
        </span>
      </span>
      <span className="sr-only">{dark ? "Mode gelap aktif" : "Mode terang aktif"}</span>
    </button>
  );
}