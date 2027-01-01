import { Skeleton } from "../components/ui";
import ThemeToggle from "./ThemeToggle";
import { useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supportsPasskeys } from "../lib/supabase";
import { biometricName } from "../lib/device";
import { useTheme } from "../lib/theme";
import { Role } from "../lib/types";
const ALL: Role[] = ["Owner", "Admin", "Staf"], OA: Role[] = ["Owner", "Admin"];
export const NAV = [
  { to: "/", label: "Dashboard", roles: ALL, ready: true },
  { to: "/persediaan", label: "Persediaan", roles: ALL, ready: true },
  { to: "/asisten", label: "Asisten AI", roles: OA, ready: true },
  { to: "/pengadaan", label: "Purchase Order", roles: OA, ready: true },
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
  "/pengadaan": "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5",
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
  ["Transaksi", ["/penjualan", "/pengadaan", "/persetujuan"]],
  ["Kelola", ["/akun", "/audit", "/jadwal", "/laporan", "/pengaturan"]],
];
const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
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
        <p className="mt-2 text-sm text-ink/70">Lain kali Anda bisa masuk pakai {biometricName}, tanpa mengetik password.</p>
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
    <NavLink key={n.to} to={n.to} end onClick={() => setMenu(false)} className={({ isActive }) => `flex items-center gap-3 whitespace-nowrap rounded-xl px-3 py-2 text-sm font-medium transition-all duration-200 hover:translate-x-0.5 ${isActive ? "bg-teal text-white shadow-md shadow-teal/30" : "text-ink/75 hover:bg-surface/80 dark:hover:bg-white/10"}`}>
      <Icon d={ICONS[n.to]} />
      {n.label}
    </NavLink>
  );
  const items = NAV.filter((n) => n.roles.includes(user.role));
  // Halaman chat mengisi layar penuh: hanya area pesan yang digulir.
  const chat = current.to === "/asisten";
  const tabs = ["/", "/persediaan", "/asisten", "/penjualan"].flatMap((to) => items.filter((n) => n.to === to));
  const tab = "flex min-h-14 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-semibold";
  return (
    <div className={`md:flex ${chat ? "flex h-dvh flex-col overflow-hidden md:flex-row" : "min-h-screen"}`}>
      {/* HP: bilah atas + menu geser */}
      <div className="sticky top-0 z-30 flex shrink-0 items-center gap-3 border-b border-white/70 bg-paper/90 px-4 py-2 backdrop-blur dark:border-line md:hidden">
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
          <button onClick={logout} className="flex w-full shrink-0 items-center gap-3 rounded-xl border border-alert/20 bg-alert/8 px-3 py-2.5 text-sm font-semibold text-alert transition duration-200 hover:border-alert/35 hover:bg-alert/15">
            <Icon d="M9 21H5V3h4M16 17l5-5-5-5M21 12H9" />
            Keluar
          </button>
        </div>
      </aside>
      <div className={`min-w-0 flex-1 ${chat ? "flex min-h-0 flex-col" : "pb-20 md:pb-0"}`}>
        <header className={`mx-4 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-ink/10 py-4 md:mx-8 md:flex md:pt-5 ${chat ? "hidden" : "flex"}`}>
          <div>
            <p className="text-sm font-semibold text-teal">Selamat datang, {user.name}</p>
            <p className="text-sm text-ink/55">{new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden md:block"><ThemeToggle /></div>
            <div className="grid size-10 place-items-center rounded-full bg-kardus text-sm font-bold text-white">{user.name.slice(0, 2).toUpperCase()}</div>
            <div className="text-sm leading-tight"><div className="font-semibold">{user.name}</div><div className="text-xs text-ink/55">{ROLE_LABEL[user.role]}</div></div>
          </div>
        </header>
        <main className={chat ? "flex min-h-0 flex-1 flex-col md:p-4" : "px-4 pb-4 pt-4 md:px-8 md:pb-8 md:pt-7"}>{error && <p role="alert" className="mb-4 rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}<div key={pathname} className={chat ? "min-h-0 flex-1" : "page-in"}><Outlet /></div></main>
        {supportsPasskeys && <BiometricPrompt />}
      </div>
      {/* HP: navigasi bawah untuk halaman yang paling sering dipakai */}
      <nav aria-label="Navigasi utama" className={`bottom-nav z-30 flex shrink-0 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden ${chat ? "" : "fixed inset-x-0 bottom-0"}`}>
        {tabs.map((n) => (
          <NavLink key={n.to} to={n.to} end className={({ isActive }) => `${tab} ${isActive ? "text-teal" : "text-ink/55"}`}>
            <Icon d={ICONS[n.to]} />
            {n.to === "/" ? "Beranda" : n.to === "/persediaan" ? "Stok" : n.to === "/asisten" ? "Asisten" : n.label}
          </NavLink>
        ))}
        <button type="button" onClick={() => setMenu(true)} className={`${tab} text-ink/55`}><Icon d="M4 6h16M4 12h16M4 18h16" />Menu</button>
      </nav>
    </div>
  );
}
