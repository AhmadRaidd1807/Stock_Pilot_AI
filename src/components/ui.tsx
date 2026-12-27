import { ReactNode, useEffect } from "react";
export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) =>
  <section className={`reveal rounded-2xl border border-white/80 bg-surface/65 p-5 shadow-lg shadow-ink/5 backdrop-blur dark:border-line dark:bg-surface/90 ${className}`}>{children}</section>;
export const CardTitle = ({ title, hint, right }: { title: string; hint?: string; right?: ReactNode }) =>
  <div className="mb-3 flex items-start justify-between gap-3"><div><h2 className="font-bold">{title}</h2>{hint && <p className="text-sm text-ink/55">{hint}</p>}</div>{right}</div>;
const TONES = { ok: "bg-teal/12 text-teal", warn: "bg-signal/30 text-ink", bad: "bg-alert/12 text-alert", mute: "bg-ink/10 text-ink/60" };
export const Badge = ({ tone, children }: { tone: keyof typeof TONES; children: ReactNode }) =>
  <span className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>;
// Skeleton: kerangka abu-abu selagi data dimuat.
const Bone = ({ className }: { className: string }) => <div className={`animate-pulse rounded-xl bg-ink/10 ${className}`} />;
const rows = (n: number, height: string) => Array.from({ length: n }, (_, i) => <Bone key={i} className={height} />);
export const Skeleton = ({ variant }: { variant: "dashboard" | "table" | "list" | "screen" | "login" }) => {
  const views = {
    dashboard: <div className="grid gap-5 xl:grid-cols-5">
      <div className="space-y-5 xl:col-span-3"><Bone className="h-36" /><Bone className="h-80" /></div>
      <div className="space-y-5 xl:col-span-2"><Bone className="h-28" /><div className="grid grid-cols-2 gap-4">{rows(4, "h-24")}</div><Bone className="h-32" /></div>
    </div>,
    table: <div className="space-y-3"><Bone className="h-6 w-1/3" />{rows(6, "h-11")}</div>,
    list: <div className="space-y-4">{rows(3, "h-28")}</div>,
    screen: <div className="flex min-h-screen gap-6 p-5">
      <div className="hidden w-52 space-y-3 md:block">{rows(9, "h-9")}</div>
      <div className="flex-1 space-y-5"><Bone className="h-10 w-64" /><Bone className="h-40" /><Bone className="h-72" /></div>
    </div>,
    login: <div className="grid min-h-dvh bg-white md:grid-cols-2">
      <div className="hidden bg-ink/90 p-14 md:block"><Bone className="h-12 w-56" /><Bone className="mt-8 h-40" /></div>
      <div className="grid place-items-center p-8"><div className="w-full max-w-sm space-y-4"><Bone className="h-12 w-44" />{rows(3, "h-12")}<Bone className="h-12" /></div></div>
    </div>,
  };
  return <div role="status" aria-label="Memuat">{views[variant]}</div>;
};
// Loading kecil di dalam tombol.
export const ButtonSpinner = () =>
  <span role="status" aria-label="Memproses" className="inline-block size-5 animate-spin rounded-full border-2 border-current border-t-transparent align-middle" />;

export const ReloadButton = ({ onClick, className = "", disabled, label = "Muat ulang" }: {
  onClick: () => void; className?: string; disabled?: boolean; label?: string;
}) => (
  <button type="button" onClick={onClick} disabled={disabled} aria-label={label} title={label}
    className={`inline-grid size-10 shrink-0 place-items-center rounded-xl border border-line bg-surface/80 text-ink/70 transition duration-200 hover:border-teal hover:text-teal active:scale-95 disabled:opacity-40 ${className}`}>
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" />
    </svg>
  </button>
);

export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/45 p-4 backdrop-blur-sm dark:bg-black/60" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`my-6 w-full rounded-2xl border border-white/80 bg-surface p-5 shadow-2xl dark:border-line ${wide ? "max-w-3xl" : "max-w-xl"}`}>
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="text-lg font-bold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Tutup" className="rounded-lg px-2 py-1 text-ink/50 hover:bg-ink/10 hover:text-ink">✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}
