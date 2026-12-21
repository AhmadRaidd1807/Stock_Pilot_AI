import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { Role } from "../lib/types";
export default function Login() {
  const { user, login } = useAuth();
  const [name, setName] = useState("");
  if (user) return <Navigate to="/" replace />;
  return (
    <div className="grid min-h-screen place-items-center p-6">
      <div className="w-full max-w-sm">
        <h1 className="text-3xl font-extrabold">StockPilot <span className="text-teal">AI</span></h1>
        <p className="mt-2 text-ink/70">Kelola stok toko, biar AI yang menyiapkan pesanannya.</p>
        <label className="mt-8 block text-sm font-semibold" htmlFor="n">Nama</label>
        <input id="n" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Dewi" className="mt-1 w-full rounded-md border border-ink/25 bg-white px-3 py-2" />
        <p className="mt-6 text-sm font-semibold">Masuk sebagai (mode demo)</p>
        <div className="mt-2 grid gap-2">
          {(["Owner", "Admin", "Staf"] as Role[]).map((r) => (
            <button key={r} onClick={() => login(name.trim() || "Pengguna", r)} className="rounded-md border border-ink/25 bg-white px-3 py-2 text-left hover:border-teal hover:bg-teal hover:text-white">{r}</button>
          ))}
        </div>
        <p className="mt-6 text-xs text-ink/60">Login asli memakai Supabase Auth di Tahap 2.</p>
      </div>
    </div>
  );
}
