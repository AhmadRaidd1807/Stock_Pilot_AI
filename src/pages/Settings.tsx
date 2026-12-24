import { useEffect, useState } from "react";
import { Card, CardTitle } from "../components/ui";
import { demoMode, supabase } from "../lib/supabase";

type Passkey = { id: string; friendly_name?: string; created_at: string };

export default function Settings() {
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function load() {
    if (!supabase) return;
    const { data, error } = await supabase.auth.passkey.list();
    if (error) setMsg("Daftar biometrik tidak bisa dimuat: " + error.message);
    else setKeys(data ?? []);
  }
  useEffect(() => { load(); }, []);

  async function enable() {
    if (!supabase) return;
    setBusy(true); setMsg("");
    const { error } = await supabase.auth.registerPasskey();
    setMsg(error ? "Belum berhasil: " + error.message : "Biometrik aktif. Lain kali bisa masuk dengan sidik jari.");
    await load(); setBusy(false);
  }

  async function remove(id: string) {
    if (!supabase) return;
    setBusy(true); setMsg("");
    const { error } = await supabase.auth.passkey.delete({ passkeyId: id });
    if (error) setMsg("Gagal menghapus: " + error.message);
    await load(); setBusy(false);
  }

  return (
    <div className="max-w-xl">
      <h1 className="mb-5 text-2xl font-extrabold">Pengaturan</h1>
      <Card>
        <CardTitle title="Login biometrik" hint="Masuk pakai sidik jari, wajah, atau PIN perangkat." />
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-t border-line py-3 text-sm">
            <span>{k.friendly_name || "Perangkat"} <span className="text-ink/55">({new Date(k.created_at).toLocaleDateString("id-ID")})</span></span>
            <button onClick={() => remove(k.id)} disabled={busy} className="font-semibold text-alert">Hapus</button>
          </div>
        ))}
        <button onClick={enable} disabled={demoMode || busy} className="mt-2 rounded-lg bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">
          {busy ? "Memproses…" : "Aktifkan biometrik"}
        </button>
        {demoMode && <p className="mt-3 text-sm text-ink/60">Bisa diaktifkan setelah Supabase tersambung.</p>}
        {msg && <p role="status" className="mt-3 text-sm">{msg}</p>}
      </Card>
    </div>
  );
}