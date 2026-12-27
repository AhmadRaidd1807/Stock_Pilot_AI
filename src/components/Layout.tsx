import { Skeleton } from "../components/ui";
import { useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supportsPasskeys } from "../lib/supabase";
import { useTheme } from "../lib/theme";
import { Role } from "../lib/types";
const ALL: Role[] = ["Owner", "Admin", "Staf"], OA: Role[] = ["Owner", "Admin"];
export const NAV = [
  { to: "/", label: "Dashboard", roles: ALL, ready: true },
  { to: "/persediaan", label: "Persediaan", roles: ALL, ready: true },
  { to: "/asisten", label: "Asisten AI", roles: OA, ready: true },
  { to: "/persetujuan", label: "Persetujuan PO", roles: OA, ready: true },
  { to: "/audit", label: "Audit Log", roles: OA, ready: true },
  { to: "/akun", label: "Daftar akun", roles: OA, ready: true },
  { to: "/pengaturan", label: "Pengaturan", roles: ALL, ready: true },
  { to: "/penjualan", label: "Penjualan", roles: ALL, ready: true },
  { to: "/supplier", label: "Supplier", roles: OA, ready: true },
  { to: "/batch", label: "Batch barang", roles: ALL, ready: true },
  { to: "/pergerakan", label: "Pergerakan stok", roles: ALL, ready: true },
  { to: "/jadwal", label: "Jadwal Otomatis", roles: OA, ready: true },
  { to: "/laporan", label: "Laporan", roles: ALL, ready: true },
];
const ROLE_LABEL: Record<Role, string> = { Owner: "Pemilik Toko", Admin: "Admin Toko", Staf: "Staf Toko" };
const ICONS: Record<string, string> = {
  "/": "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  "/asisten": "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z",
  "/persediaan": "M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8",
  "/batch": "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  "/pergerakan": "M4 8h14l-4-4M20 16H6l4 4",
  "/supplier": "M3 6h11v10H3zM14 10h4l3 3v3h-7M7 19a1.5 1.5 0 1 0 0-3M17 19a1.5 1.5 0 1 0 0-3",
  "/penjualan": "M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  "/persetujuan": "M5 4h14v16H5zM8 12l3 3 5-6",
  "/akun": "M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21c0-4 3-7 7-7s7 3 7 7M17 8v6M14 11h6",
  "/audit": "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 2",
  "/pengaturan": "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  "/jadwal": "M4 6h16v14H4zM4 10h16M9 15h6",
  "/laporan": "M5 20V10M12 20V4M19 20v-7",
};
const GROUPS: [string, string[]][] = [
  ["", ["/", "/asisten"]],
  ["Stok", ["/persediaan", "/batch", "/pergerakan", "/supplier"]],
  ["Transaksi", ["/penjualan", "/persetujuan"]],
  ["Kelola", ["/akun", "/audit", "/jadwal", "/laporan", "/pengaturan"]],
];
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
const Sun = () => (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2.5M12 19.5V22M4.2 4.2l1.8 1.8M18 18l1.8 1.8M2 12h2.5M19.5 12H22M4.2 19.8 6 18M18 6l1.8-1.8"/></svg>
);
const Moon = () => (
  <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><path d="M21 14.5A8.5 8.5 0 1 1 9.5 3a7 7 0 1 0 11.5 11.5z"/></svg>
);
const ThemeToggle = () => {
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
};
// Ditanyakan sekali per perangkat setelah login
function BiometricPrompt() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => { try { return !localStorage.getItem("bio-asked"); } catch { return false; } });
  if (!open) return null;
  const close = () => { try { localStorage.setItem("bio-asked", "1"); } catch { /* abaikan */ } setOpen(false); };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-6 dark:bg-black/60">
      <div role="dialog" aria-modal="true" aria-labelledby="bio" className="w-full max-w-sm rounded-2xl bg-surface p-6 text-center shadow-2xl">
        <h2 id="bio" className="text-xl font-extrabold">Aktifkan biometrik?</h2>
        <p className="mt-2 text-sm text-ink/70">Lain kali Anda bisa masuk pakai sidik jari, tanpa mengetik password.</p>
        <button onClick={() => { close(); navigate("/pengaturan"); }} className="mt-5 w-full rounded-lg bg-teal py-2.5 font-semibold text-white">Atur sekarang</button>
        <button onClick={close} className="mt-2 w-full py-2 text-sm font-semibold text-ink/60">Nanti saja</button>
      </div>
    </div>
  );
}
export default function Layout() {
  const { user, loading, error, logout } = useAuth();
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  if (loading) return <Skeleton variant="screen" />;
  if (!user) return <Navigate to="/login" replace />;
  const current = NAV.find((n) => n.to === (pathname.toLowerCase().replace(/\/+$/, "") || "/"));
  if (!current || !current.roles.includes(user.role)) return <Navigate to="/" replace />;
  const link = (n: (typeof NAV)[number]) => (
    <NavLink key={n.to} to={n.to} end onClick={() => setMenu(false)} className={({ isActive }) => `flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium ${isActive ? "bg-teal text-white shadow-md shadow-teal/30" : "text-ink/75 hover:bg-surface/80 dark:hover:bg-white/10"}`}>
      <Icon d={ICONS[n.to]} />
      {n.label}
    </NavLink>
  );
  const items = NAV.filter((n) => n.roles.includes(user.role));
  return (
    <div className="min-h-screen md:flex">
      {/* HP: bilah atas + menu geser */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-white/70 bg-paper/90 px-4 py-3 backdrop-blur dark:border-line md:hidden">
        <button onClick={() => setMenu(true)} aria-label="Buka menu" aria-expanded={menu} className="rounded-xl bg-surface p-2 shadow-sm"><Icon d="M4 6h16M4 12h16M4 18h16" /></button>
        <div className="text-lg font-extrabold">Stock<span className="text-kardus">Pilot</span></div>
        <div className="ml-auto"><ThemeToggle /></div>
      </div>
      {menu && <button aria-label="Tutup menu" onClick={() => setMenu(false)} className="fixed inset-0 z-40 bg-ink/40 md:hidden" />}
      <aside className={`fixed inset-y-0 left-0 z-50 flex w-64 flex-col gap-3 overflow-y-auto border-r border-white/70 bg-paper p-4 transition-all duration-300 dark:border-line md:visible md:sticky md:top-0 md:z-auto md:h-screen md:w-60 md:shrink-0 md:translate-x-0 md:bg-white/45 md:backdrop-blur md:dark:bg-surface/40 ${menu ? "visible translate-x-0 shadow-2xl" : "invisible -translate-x-full"}`}>
        <div className="shrink-0 px-3 py-2 text-xl font-extrabold">Stock<span className="text-kardus">Pilot</span></div>
        <nav className="flex flex-col gap-1">
          {GROUPS.map(([title, paths]) => {
            const group = paths.flatMap((to) => items.filter((n) => n.to === to));
            if (!group.length) return null;
            return (
              <div key={title} className="flex flex-col gap-1">
                {title && <p className="mt-4 mb-1 px-3 text-xs font-semibold text-ink/45">{title}</p>}
                {group.map(link)}
              </div>
            );
          })}
        </nav>
        <div className="mt-auto space-y-1">
          <button onClick={logout} className="flex w-full shrink-0 items-center gap-3 rounded-xl bg-[#c62828] px-3 py-2.5 text-sm font-semibold text-white shadow-sm transition duration-200 hover:-translate-y-0.5 hover:bg-[#b71c1c] hover:shadow-md active:translate-y-0 dark:bg-[#dc2626] dark:hover:bg-[#b91c1c]">
            <Icon d="M9 21H5V3h4M16 17l5-5-5-5M21 12H9" />
            Keluar
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="mx-4 flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 py-4 md:mx-8 md:pt-5">
          <div>
            <p className="text-sm font-semibold text-teal">Selamat datang, {user.name}</p>
            <p className="text-sm text-ink/55">{new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="hidden md:block"><ThemeToggle /></div>
            <div className="grid size-10 place-items-center rounded-full bg-kardus text-sm font-bold text-white">{user.name.slice(0, 2).toUpperCase()}</div>
            <div className="text-sm leading-tight"><div className="font-semibold">{user.name}</div><div className="text-xs text-ink/55">{ROLE_LABEL[user.role]}</div></div>
          </div>
        </header>
        <main className="px-4 pb-4 pt-6 md:px-8 md:pb-8 md:pt-7">{error && <p role="alert" className="mb-4 rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}<Outlet /></main>
        {supportsPasskeys && <BiometricPrompt />}
      </div>
    </div>
  );
}
