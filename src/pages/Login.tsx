import { FormEvent, useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Role } from "../lib/types";
export default function Login() {
  const { user, loading, demo, login, signIn } = useAuth();
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  if (user) return <Navigate to="/" replace />;
  if (loading) return null;
  async function submit(e: FormEvent) { e.preventDefault(); setBusy(true); setErr(await signIn(email, pw)); setBusy(false); }
  const field = "mt-1 w-full rounded-lg border border-line bg-white px-3 py-2";
  return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-3xl font-extrabold">StockPilot <span className="text-teal">AI</span></h1>
        <p className="mt-2 text-ink/70">Kelola stok toko, biar AI yang menyiapkan pesanannya.</p>
        {demo ? (<>
          <label className="mt-8 block text-sm font-semibold" htmlFor="n">Nama</label>
          <input id="n" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Dewi" className={field} />
          <p className="mt-6 text-sm font-semibold">Masuk sebagai (mode demo)</p>
          <div className="mt-2 grid gap-2">{(["Owner", "Admin", "Staf"] as Role[]).map((r) => (
            <button key={r} onClick={() => login(name.trim() || "Pengguna", r)} className="rounded-lg border border-line bg-white px-3 py-2 text-left hover:border-teal hover:bg-teal hover:text-white">{r}</button>))}</div>
          <p className="mt-6 text-xs text-ink/60">Isi VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY di .env.local untuk login asli.</p>
        </>) : (
          <form onSubmit={submit} className="mt-8">
            <label className="block text-sm font-semibold" htmlFor="e">Email</label>
            <input id="e" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
            <label className="mt-4 block text-sm font-semibold" htmlFor="p">Password</label>
            <input id="p" type="password" required value={pw} onChange={(e) => setPw(e.target.value)} className={field} />
            {err && <p role="alert" className="mt-3 text-sm text-alert">{err}</p>}
            <button disabled={busy} className="mt-6 w-full rounded-lg bg-teal py-2 font-semibold text-white disabled:opacity-50">{busy ? "Memeriksa…" : "Masuk"}</button>
          </form>)}
      </div>
    </div>
  );
}
