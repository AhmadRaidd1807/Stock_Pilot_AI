import { useEffect, useState } from "react";
import { Navigate, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { getPOs } from "../lib/api";
import { Role } from "../lib/types";
const ALL: Role[] = ["Owner", "Admin", "Staf"], OA: Role[] = ["Owner", "Admin"];
export const NAV = [
  { to: "/", label: "Dashboard", roles: ALL, ready: true },
  { to: "/persediaan", label: "Persediaan", roles: ALL, ready: true },
  { to: "/asisten", label: "Asisten AI", roles: OA, ready: true },
  { to: "/persetujuan", label: "Persetujuan PO", roles: OA, ready: true },
  { to: "/audit", label: "Audit Log", roles: OA, ready: true },
  { to: "/pengaturan", label: "Pengaturan", roles: ALL, ready: true },
  { to: "/penjualan", label: "Penjualan", roles: ALL, ready: false },
  { to: "/supplier", label: "Supplier", roles: OA, ready: false },
  { to: "/jadwal", label: "Jadwal Otomatis", roles: OA, ready: false },
  { to: "/laporan", label: "Laporan", roles: ALL, ready: false },
];
const ROLE_LABEL: Record<Role, string> = { Owner: "Pemilik Toko", Admin: "Admin Toko", Staf: "Staf Toko" };
// Ditanyakan sekali per perangkat setelah login
function BiometricPrompt() {
  const navigate = useNavigate();
  const [open, setOpen] = useState(() => { try { return !localStorage.getItem("bio-asked"); } catch { return false; } });
  if (!open) return null;
  const close = () => { try { localStorage.setItem("bio-asked", "1"); } catch { /* abaikan */ } setOpen(false); };
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-6">
      <div role="dialog" aria-modal="true" aria-labelledby="bio" className="w-full max-w-sm rounded-2xl bg-white p-6 text-center">
        <h2 id="bio" className="text-xl font-extrabold">Aktifkan biometrik?</h2>
        <p className="mt-2 text-sm text-ink/70">Lain kali Anda bisa masuk pakai sidik jari, tanpa mengetik password.</p>
        <button onClick={() => { close(); navigate("/pengaturan"); }} className="mt-5 w-full rounded-lg bg-teal py-2.5 font-semibold text-white">Atur sekarang</button>
        <button onClick={close} className="mt-2 w-full py-2 text-sm font-semibold text-ink/60">Nanti saja</button>
      </div>
    </div>
  );
}
export default function Layout() {
  const { user, loading, demo, setRole, logout } = useAuth();
  const { pathname } = useLocation();
  const [pending, setPending] = useState(0);
  useEffect(() => { getPOs().then((p) => setPending(p.filter((x) => x.status === "draft").length)); }, [pathname]);
  if (loading) return <p className="p-8 text-ink/60">Memuat…</p>;
  if (!user) return <Navigate to="/login" replace />;
  const current = NAV.find((n) => n.to === pathname);
  if (current && !current.roles.includes(user.role)) return <Navigate to="/" replace />;
  const link = (n: (typeof NAV)[number]) => (
    <NavLink key={n.to} to={n.to} end className={({ isActive }) => `flex items-center justify-between whitespace-nowrap rounded-lg px-3 py-2 text-sm ${isActive ? "bg-teal font-semibold text-white" : "text-white/70 hover:bg-white/8 hover:text-white"}`}>
      {n.label}
      {n.to === "/persetujuan" && pending > 0 && <span className="ml-2 rounded-full bg-signal px-1.5 text-xs font-bold text-ink">{pending}</span>}
      {n.to === "/asisten" && <span className="ml-2 rounded bg-white/15 px-1.5 text-[10px] font-semibold">Agen</span>}
    </NavLink>
  );
  const items = NAV.filter((n) => n.roles.includes(user.role));
  return (
    <div className="min-h-screen md:flex">
      <aside className="flex gap-3 overflow-x-auto bg-ink p-3 text-white md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0 md:flex-col md:overflow-y-auto md:p-4">
        <div className="shrink-0 px-2 py-1"><div className="text-lg font-extrabold">StockPilot <span className="text-signal">AI</span></div><div className="hidden text-xs text-white/50 md:block">Manajemen persediaan otonom</div></div>
        <nav className="flex gap-1 md:flex-col">
          {items.filter((n) => n.ready).map(link)}
          <p className="mt-4 hidden px-3 text-xs text-white/40 md:block">Segera hadir</p>
          {items.filter((n) => !n.ready).map(link)}
        </nav>
        <div className={`mt-4 hidden rounded-lg bg-white/8 p-3 ${demo ? "md:block" : ""}`}>
          <p className="text-xs text-white/60">Mode demo: ganti peran</p>
          <div className="mt-2 grid grid-cols-3 gap-1">
            {(["Owner", "Admin", "Staf"] as Role[]).map((r) => <button key={r} onClick={() => setRole(r)} className={`rounded-md py-1 text-xs font-semibold ${user.role === r ? "bg-teal text-white" : "bg-ink/60 text-white/70"}`}>{r}</button>)}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-3 md:mt-auto md:border-t md:border-white/15 md:pt-3">
          <div className="grid size-9 place-items-center rounded-full bg-signal text-sm font-bold text-ink">{user.name.slice(0, 2).toUpperCase()}</div>
          <div className="text-sm leading-tight"><div className="font-semibold">{user.name}</div><div className="text-xs text-white/60">{ROLE_LABEL[user.role]}</div></div>
          <button onClick={logout} className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-md bg-red-600 px-3 py-2 text-sm font-semibold text-white transition hover:bg-red-700">
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="size-4" aria-hidden="true">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
              <polyline points="16 17 21 12 16 7" />
              <line x1="21" y1="12" x2="9" y2="12" />
            </svg>
            Keluar
          </button>
        </div>
      </aside>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center gap-3 border-b border-line bg-white px-5 py-3 md:px-8">
          <div className="text-sm text-ink/55">StockPilot AI <span className="mx-1">/</span> <span className="font-semibold text-ink">{current?.label ?? "Dashboard"}</span></div>
          <input aria-label="Cari" placeholder="Cari produk atau SKU" className="ml-auto w-56 rounded-lg border border-line bg-paper px-3 py-1.5 text-sm" />
          <span className="rounded-full bg-teal/12 px-3 py-1 text-xs font-semibold text-teal">Toko buka</span>
          <span className="text-sm text-ink/60">{new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "short", year: "numeric" })}</span>
        </header>
        <main className="max-w-6xl p-5 md:p-8"><Outlet /></main>
        <BiometricPrompt />
      </div>
    </div>
  );
}