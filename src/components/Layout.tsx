import { Skeleton } from "../components/ui";
import ThemeToggle from "./ThemeToggle";
import NotificationBell from "./NotificationBell";
import { PointerEvent, useCallback, useEffect, useRef, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supportsPasskeys } from "../lib/supabase";
import { biometricName } from "../lib/device";
import { useTheme } from "../lib/theme";
import { Role } from "../lib/types";
const ALL: Role[] = ["Owner", "Admin", "Staf"], OA: Role[] = ["Owner", "Admin"];
export const NAV = [
  { to: "/stock-in", label: "Stock-In", roles: OA, ready: true },
  { to: "/stock-out", label: "Stock-Out", roles: ALL, ready: true },
  { to: "/label-qr", label: "Label QR", roles: ALL, ready: true },
  { to: "/kasir", label: "Kasir / POS", roles: ALL, ready: true },
  { to: "/penerimaan", label: "Penerimaan Barang", roles: OA, ready: true },
  { to: "/kategori", label: "Kategori Produk", roles: ALL, ready: true },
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
  { to: "/notifikasi", label: "Notifikasi", roles: ALL, ready: true },
];
const ROLE_LABEL: Record<Role, string> = { Owner: "Pemilik Toko", Admin: "Admin Toko", Staf: "Staf Toko" };
const ICONS: Record<string, string> = {
  "/stock-in": "M4 4h10v16H4zM21 12H10M14 8l-4 4 4 4",
  "/stock-out": "M4 4h10v16H4zM10 12h11M17 8l4 4-4 4",
  "/label-qr": "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM19 19h2v2h-2z",
  "/kasir": "M3 3h18v14H3zM7 21h10M12 17v4M7 7h3M14 7h3",
  "/penerimaan": "M3 8h18v12H3zM12 3v10M8 9l4 4 4-4",
  "/kategori": "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z",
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
  "/notifikasi": "M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20h4",
};
const GROUPS: [string, string[]][] = [
  ["", ["/", "/asisten", "/notifikasi"]],
  ["Stok", ["/persediaan", "/stock-in", "/stock-out", "/label-qr", "/kategori", "/batch", "/pergerakan", "/supplier"]],
  ["Transaksi", ["/kasir", "/penjualan", "/penerimaan", "/pengadaan", "/persetujuan"]],
  ["Kelola", ["/akun", "/audit", "/jadwal", "/laporan", "/pengaturan"]],
];
const Icon = ({ d, className = "size-4" }: { d: string; className?: string }) => (
  <svg viewBox="0 0 24 24" className={`${className} shrink-0`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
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
const LOGOUT = "M9 21H5V3h4M16 17l5-5-5-5M21 12H9";
const SHORT: Record<string, string> = { "/": "Beranda", "/persediaan": "Stok", "/asisten": "Asisten" };
// HP: lembar menu dari bawah. Ditutup lewat latar, tombol Escape, atau geser ke bawah.
function MenuSheet({ open, items, onClose, onLogout }: { open: boolean; items: (typeof NAV)[number][]; onClose: () => void; onLogout: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<number | null>(null);
  const [drag, setDrag] = useState(0);
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    const wide = window.matchMedia("(min-width: 768px)");
    const resize = () => { if (wide.matches) onClose(); };
    document.addEventListener("keydown", key);
    wide.addEventListener("change", resize);
    document.body.style.overflow = "hidden";
    ref.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener("keydown", key);
      wide.removeEventListener("change", resize);
      document.body.style.overflow = "";
      before?.focus({ preventScroll: true });
    };
  }, [open, onClose]);
  const move = (e: PointerEvent) => { if (start.current !== null) setDrag(Math.max(0, e.clientY - start.current)); };
  const end = () => { if (drag > 70) onClose(); start.current = null; setDrag(0); };
  return (
    <div className="md:hidden">
      <button type="button" aria-label="Tutup menu" tabIndex={-1} onClick={onClose} className={`fixed inset-0 z-40 bg-black/45 transition-[opacity,visibility] duration-300 ${open ? "visible opacity-100" : "invisible opacity-0"}`} />
      <div ref={ref} role="dialog" aria-modal="true" aria-label="Menu" tabIndex={-1} style={drag ? { transform: `translateY(${drag}px)`, transition: "none" } : undefined}
        className={`fixed inset-x-0 bottom-0 z-50 max-h-[88dvh] overflow-y-auto overscroll-contain rounded-t-3xl border-t border-line bg-surface px-3 pb-[calc(env(safe-area-inset-bottom)+0.75rem)] shadow-2xl outline-none transition-[translate,visibility] duration-300 ease-out ${open ? "visible translate-y-0" : "invisible translate-y-full"}`}>
        <div onPointerDown={(e) => { start.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} className="flex cursor-grab touch-none justify-center py-3">
          <span className="h-1.5 w-10 rounded-full bg-line" />
        </div>
        <nav aria-label="Menu lainnya" className="grid grid-cols-3 gap-2 min-[360px]:grid-cols-4">
          {items.map((n) => (
            <NavLink key={n.to} to={n.to} end onClick={onClose} className={({ isActive }) => `flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl px-1 text-center text-[11px] font-semibold leading-tight ${isActive ? "bg-teal text-white" : "bg-ink/5 text-ink/75"}`}>
              <Icon d={ICONS[n.to]} className="size-5" />
              {n.label}
            </NavLink>
          ))}
          <button type="button" onClick={onLogout} className="flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-2xl bg-alert/10 px-1 text-[11px] font-semibold text-alert">
            <Icon d={LOGOUT} className="size-5" />
            Keluar
          </button>
        </nav>
      </div>
    </div>
  );
}
export default function Layout() {
  const { user, loading, error, logout } = useAuth();
  const { pathname } = useLocation();
  const [menu, setMenu] = useState(false);
  const closeMenu = useCallback(() => setMenu(false), []);
  // Tombol kembali di HP ikut menutup menu.
  useEffect(() => { setMenu(false); }, [pathname]);
  if (loading) return <Skeleton variant="screen" />;
  if (!user) return <Navigate to="/login" replace />;
  const current = NAV.find((n) => n.to === (pathname.toLowerCase().replace(/\/+$/, "") || "/"));
  if (!current || !current.roles.includes(user.role)) return <Navigate to="/" replace />;
  const link = (n: (typeof NAV)[number]) => (
    <NavLink key={n.to} to={n.to} end title={n.label} className={({ isActive }) => `side-link relative flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 transition-colors duration-200 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-full before:bg-teal before:transition-transform before:duration-300 ${isActive ? "bg-teal/15 font-semibold text-teal before:scale-y-100" : "font-medium text-ink/70 before:scale-y-0 hover:bg-ink/5 hover:text-ink"}`}>
      <Icon d={ICONS[n.to]} />
      <span className="side-label">{n.label}</span>
    </NavLink>
  );
  const items = NAV.filter((n) => n.roles.includes(user.role));
  // Halaman chat mengisi layar penuh: hanya area pesan yang digulir.
  const chat = current.to === "/asisten";
  const tabs = ["/", "/persediaan", "/asisten", "/penjualan"].flatMap((to) => items.filter((n) => n.to === to));
  const tab = "flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold";
  const pill = (active: boolean) => `relative grid h-7 w-12 place-items-center before:absolute before:inset-0 before:rounded-full before:bg-teal/15 before:transition before:duration-300 ${active ? "" : "before:scale-x-50 before:opacity-0"}`;
  const rest = GROUPS.flatMap(([, paths]) => paths).flatMap((to) => items.filter((n) => n.to === to && !tabs.includes(n)));
  const inMenu = menu || rest.includes(current);
  return (
    <div className={`md:flex ${chat ? "flex h-dvh flex-col overflow-hidden md:flex-row" : "min-h-screen"}`}>
      {/* HP: bilah atas */}
      <div className="sticky top-0 z-30 flex shrink-0 items-center gap-3 border-b border-white/70 bg-paper/90 px-4 py-2 backdrop-blur dark:border-line md:hidden">
        <div className="text-lg font-extrabold">Stock<span className="text-kardus">Pilot</span></div>
        <div className="ml-auto flex items-center gap-2"><NotificationBell /><ThemeToggle /></div>
      </div>
      {/* Layar lebar: sidebar setinggi layar, isinya menyesuaikan tanpa digulir */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col gap-2 overflow-hidden border-r border-white/70 bg-white/45 p-3 backdrop-blur dark:border-line dark:bg-surface/40 md:flex">
        <div className="shrink-0 px-3 py-1 text-lg font-extrabold">Stock<span className="text-kardus">Pilot</span></div>
        <nav aria-label="Navigasi samping" className="side-nav">
          {GROUPS.map(([title, paths]) => {
            const group = paths.flatMap((to) => items.filter((n) => n.to === to));
            if (!group.length) return null;
            return (
              <div key={title} className="contents">
                {title && <p className="side-title px-3 font-semibold text-ink/45">{title}</p>}
                {group.map(link)}
              </div>
            );
          })}
        </nav>
        <div className="border-t border-line/70" />
        <button onClick={logout} title="Keluar" className="flex w-full shrink-0 items-center gap-3 rounded-lg px-3 py-2 text-[12.5px] font-semibold text-alert transition duration-200 hover:bg-alert/10">
          <Icon d={LOGOUT} />
          Keluar
        </button>
      </aside>
      <div className={`min-w-0 flex-1 ${chat ? "flex min-h-0 flex-col" : "pb-[calc(5rem+env(safe-area-inset-bottom))] md:pb-0"}`}>
        <header className={`mx-4 shrink-0 flex-wrap items-center justify-between gap-3 border-b border-ink/10 py-4 md:mx-8 md:flex md:pt-5 ${chat ? "hidden" : "flex"}`}>
          <div>
            <p className="text-sm font-semibold text-teal">Selamat datang, {user.name}</p>
            <p className="text-sm text-ink/55">{new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="hidden items-center gap-3 md:flex"><NotificationBell /><ThemeToggle /></div>
            <div className="grid size-10 place-items-center rounded-full bg-kardus text-sm font-bold text-white">{user.name.slice(0, 2).toUpperCase()}</div>
            <div className="hidden text-sm leading-tight sm:block"><div className="font-semibold">{user.name}</div><div className="text-xs text-ink/55">{ROLE_LABEL[user.role]}</div></div>
          </div>
        </header>
        <main className={chat ? "flex min-h-0 flex-1 flex-col md:p-4" : "px-4 pb-4 pt-4 md:px-8 md:pb-8 md:pt-7"}>{error && <p role="alert" className="mb-4 rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}<div key={pathname} className={chat ? "min-h-0 flex-1" : "page-in"}><Outlet /></div></main>
        {supportsPasskeys && <BiometricPrompt />}
      </div>
      {/* HP: navigasi bawah untuk halaman yang paling sering dipakai */}
      <nav aria-label="Navigasi utama" className={`bottom-nav z-30 flex shrink-0 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden ${chat ? "" : "fixed inset-x-0 bottom-0"}`}>
        {tabs.map((n) => (
          <NavLink key={n.to} to={n.to} end className={({ isActive }) => `${tab} ${isActive && !menu ? "text-teal" : "text-ink/55"}`}>
            {({ isActive }) => <><span className={pill(isActive && !menu)}><Icon d={ICONS[n.to]} className="size-5" /></span>{SHORT[n.to] ?? n.label}</>}
          </NavLink>
        ))}
        <button type="button" onClick={() => setMenu(true)} aria-haspopup="dialog" aria-expanded={menu} className={`${tab} ${inMenu ? "text-teal" : "text-ink/55"}`}>
          <span className={pill(inMenu)}><Icon d="M4 6h16M4 12h16M4 18h16" className="size-5" /></span>Menu
        </button>
      </nav>
      <MenuSheet open={menu} items={rest} onClose={closeMenu} onLogout={logout} />
    </div>
  );
}