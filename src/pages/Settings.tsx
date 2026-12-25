import { useEffect, useState } from "react";
import { Card, CardTitle, ButtonSpinner } from "../components/ui";
import { supportsPasskeys, supabase } from "../lib/supabase";

type Passkey = { id: string; friendly_name?: string; created_at: string };

export default function Settings() {
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState("");
  const [msg, setMsg] = useState("");

  async function load() {
    if (!supabase) return;
    try {
      const { data, error } = await supabase.auth.passkey.list();
      if (error) throw error;
      setKeys(data ?? []);
    } catch {
      setMsg("Daftar passkey gagal dimuat. Periksa koneksi dan konfigurasi biometrik.");
    }
  }
  useEffect(() => { void load(); }, []);

  async function updateKey(id?: string) {
    if (!supabase || busy) return;
    setBusy(true);
    setMsg("");
    try {
      const result = id
        ? await supabase.auth.passkey.delete({ passkeyId: id })
        : await supabase.auth.registerPasskey();
      if (result.error) throw result.error;
      setMsg(id ? "Passkey dihapus." : "Passkey terdaftar. Anda dapat menggunakannya saat masuk.");
      await load();
    } catch {
      setMsg(!id && keys.length
        ? "Pendaftaran tidak jadi. Kalau perangkat ini sudah ada di daftar, langsung pakai saja saat masuk."
        : "Perubahan passkey gagal. Periksa perangkat atau coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="">
      <h1 className="mb-5 text-2xl font-extrabold">Pengaturan</h1>
      <Card>
        <CardTitle title="Face ID & biometrik" hint="Masuk pakai wajah, sidik jari, atau PIN perangkat." />
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-t border-line py-3 text-sm">
            <span>{k.friendly_name || "Perangkat"} <span className="text-ink/55">({new Date(k.created_at).toLocaleDateString("id-ID")})</span></span>
            <button onClick={() => updateKey(k.id)} disabled={busy} className="font-semibold text-alert">Hapus</button>
          </div>
        ))}
        <div className="mt-2 flex flex-wrap gap-2">
          {["Face ID", "Biometrik"].map((label) => (
            <button key={label} onClick={() => { setMethod(label); void updateKey(); }} disabled={!supportsPasskeys || busy} className="min-w-40 rounded-lg bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">
              {busy && method === label ? <ButtonSpinner /> : "Daftarkan " + label}
            </button>
          ))}
        </div>
        <p className="mt-3 text-sm text-ink/60">Satu perangkat cukup didaftarkan sekali. Wajah atau sidik jari dipilih oleh perangkat.</p>
        {!supportsPasskeys && <p className="mt-3 text-sm text-ink/60">Perangkat atau origin ini belum mendukung passkey.</p>}
        {msg && <p role="status" className="mt-3 text-sm">{msg}</p>}
      </Card>
    </div>
  );
}