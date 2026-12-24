import { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { Role } from "../lib/types";

// Gambar panel kiri: taruh file di public/login.jpg
const panel = { backgroundImage: "linear-gradient(rgba(15,42,46,.55), rgba(15,42,46,.75)), url(/login.jpg)" };
const field = "mt-1 w-full font-normal rounded-lg border border-line bg-white px-3 py-2.5";

const Fingerprint = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
    <path d="M5 6.5a9 9 0 0 1 14 0M3.5 11a8.5 8.5 0 0 1 17 0v2.5M6 17c-.6-1.6-.5-3.6-.5-6a6.5 6.5 0 0 1 13 0c0 3 .2 5-.8 7.500M9 20c-1-2.500-.5-5.500-.5-9a3.500 3.500 0 0 1 7 0c0 4 0 7-1.500 10M12 11c0 4 .2 7-1 10" />
  </svg>
);

export default function Login() {
  const { user, loading, demo, login, signIn } = useAuth();
  const [role, setRole] = useState<Role>("Owner");
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  if (loading) return null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (demo) return login(email.split("@")[0], role);
    setBusy(true);
    const message = await signIn(email, pw, role);
    setErr(message);
    setBusy(false);
  }

  async function fingerprintLogin() {
    if (!supabase) return;
    setErr(null);
    setBusy(true);
    const { error } = await supabase.auth.signInWithPasskey();
    if (error) {
      setErr("Login sidik jari gagal. Masuk pakai password, atau aktifkan biometrik di Pengaturan dulu.");
      setBusy(false);
    } else {
      window.location.assign("/");
    }
  }

  return (
    <div className="grid min-h-screen md:grid-cols-2">
      <aside style={panel} className="relative hidden items-center bg-teal bg-cover bg-center p-16 text-white md:flex">
        <p className="absolute left-16 top-12 text-xl font-extrabold">StockPilot AI</p>
        <div>
          <h2 className="max-w-md text-4xl font-extrabold leading-tight">Stok opname beres, rak nggak keburu kosong.</h2>
          <p className="mt-4 max-w-sm text-white/80">Cek barang yang menipis dan setujui pesanan dari satu tempat.</p>
        </div>
      </aside>

      <main className="grid place-items-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-line bg-white p-8 shadow-sm">
          <h1 className="text-center text-3xl font-extrabold">Masuk</h1>
          <p className="mt-2 text-center text-ink/70">Masuk sebagai {role}</p>

          <div role="group" aria-label="Pilih peran" className="mt-6 grid grid-cols-3 gap-1 rounded-xl bg-paper p-1">
            {(["Owner", "Admin", "Staf"] as Role[]).map((r) => (
              <button key={r} type="button" aria-pressed={role === r} onClick={() => { setRole(r); setErr(null); }}
                className={`rounded-lg py-2 text-sm font-semibold ${role === r ? "bg-teal text-white" : "text-ink/60 hover:text-ink"}`}>{r}</button>
            ))}
          </div>

          <form onSubmit={submit} className="mt-6 space-y-4">
            <label className="block text-sm font-semibold">Email
              <input type="email" autoComplete="username" required placeholder="nama@toko.com" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
            </label>
            <label className="block text-sm font-semibold">Password
              <input type="password" autoComplete="current-password" required placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} className={field} />
            </label>
            {err && <p role="alert" className="text-sm text-alert">{err}</p>}
            <button disabled={busy} className="w-full rounded-lg bg-teal py-2.5 font-semibold text-white disabled:opacity-50">{busy ? "Memeriksa…" : `Masuk sebagai ${role}`}</button>
          </form>

          <button type="button" onClick={fingerprintLogin} disabled={demo || busy} className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg border border-line py-2.5 font-semibold disabled:opacity-50">
            <Fingerprint /> Masuk dengan sidik jari
          </button>
          {demo && <p className="mt-4 text-center text-xs text-ink/60">Mode demo: email dan password apa saja bisa. Sidik jari aktif setelah Supabase tersambung.</p>}
        </div>
      </main>
    </div>
  );
}