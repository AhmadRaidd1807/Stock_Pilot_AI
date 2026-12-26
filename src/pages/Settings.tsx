import { useEffect, useState } from "react";
import { Card, CardTitle, ButtonSpinner } from "../components/ui";
import ThemeToggle from "../components/ThemeToggle";
import { supportsPasskeys, supabase } from "../lib/supabase";

type Passkey = { id: string; friendly_name?: string; created_at: string };

// Web hanya bisa menebak jenis perangkat. Metode yang benar-benar dipakai ditentukan sistem HP/laptop.
const ua = navigator.userAgent;
// iPad di Safari terbaca sebagai Mac, bedanya layar sentuh.
const isIpad = /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
const methods = /iPhone|iPod/.test(ua) ? ["Aktifkan Face ID"]
  : isIpad ? ["Aktifkan Face ID / Touch ID"]
  : /Macintosh/.test(ua) ? ["Aktifkan Touch ID"]
  : /Android/.test(ua) ? ["Aktifkan sidik jari"]
  : ["Aktifkan wajah (Windows Hello)", "Aktifkan sidik jari"];

export default function Settings() {
  const [keys, setKeys] = useState<Passkey[]>([]);
  const [busy, setBusy] = useState(false);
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
  // Cek apakah perangkat punya kunci layar/biometrik sama sekali.
  const [available, setAvailable] = useState(supportsPasskeys);
  useEffect(() => {
    if (supportsPasskeys) void PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable().then(setAvailable);
  }, []);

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
      <Card className="mb-5">
        <CardTitle title="Tampilan" hint="Pilih mode terang atau gelap." right={<ThemeToggle className="border border-line bg-white/70" />} />
      </Card>
      <Card>
        <CardTitle title="Face ID & biometrik" hint="Masuk pakai wajah, sidik jari, atau PIN perangkat." />
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-t border-line py-3 text-sm">
            <span>{k.friendly_name || "Perangkat"} <span className="text-ink/55">({new Date(k.created_at).toLocaleDateString("id-ID")})</span></span>
            <button onClick={() => updateKey(k.id)} disabled={busy} className="font-semibold text-alert">Hapus</button>
          </div>
        ))}
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {methods.map(label => <button key={label} onClick={() => updateKey()} disabled={!available || busy} className="w-full rounded-lg sm:w-auto sm:min-w-56 bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? <ButtonSpinner /> : label}
          </button>)}
        </div>
        <p className="mt-3 text-sm text-ink/60">Cukup daftar sekali per perangkat. Jendela sistem yang muncul menentukan wajah, sidik jari, atau PIN, sesuai yang sudah diatur di perangkat.</p>
        {!available && <p className="mt-3 text-sm text-ink/60">Perangkat ini belum punya biometrik atau kunci layar yang bisa dipakai.</p>}
        {msg && <p role="status" className="mt-3 text-sm">{msg}</p>}
      </Card>
    </div>
  );
}