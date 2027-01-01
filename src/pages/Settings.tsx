import { FormEvent, useEffect, useState } from "react";
import { Card, CardTitle, ButtonSpinner } from "../components/ui";
import ThemeToggle from "../components/ThemeToggle";
import { supportsPasskeys, supabase } from "../lib/supabase";
import { biometricMethods as methods } from "../lib/device";

type Passkey = { id: string; friendly_name?: string; created_at: string };

function ChangePassword() {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const current = String(data.get("current")), next = String(data.get("next"));
    if (next !== String(data.get("repeat"))) { setMsg("Ulangan password baru tidak sama."); return; }
    if (next === current) { setMsg("Password baru harus beda dari yang lama."); return; }
    setBusy(true);
    setMsg("");
    try {
      const email = (await supabase.auth.getUser()).data.user?.email;
      if (!email) throw new Error("Sesi berakhir. Masuk kembali.");
      // Password lama dicek dulu, supaya orang yang meminjam perangkat tidak bisa menggantinya.
      if ((await supabase.auth.signInWithPassword({ email, password: current })).error) throw new Error("Password lama salah atau tidak bisa diperiksa.");
      if ((await supabase.auth.updateUser({ password: next })).error) throw new Error("Password baru ditolak. Coba yang lebih kuat.");
      form.reset();
      setMsg("Password berhasil diganti.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Password gagal diganti.");
    } finally {
      setBusy(false);
    }
  }

  const field = "mt-1 block w-full rounded-lg border border-line bg-surface px-3 py-2";
  return <Card className="mb-5">
    <CardTitle title="Ganti password" hint="Minimal 12 karakter." />
    <form onSubmit={submit} className="grid gap-3 text-sm sm:max-w-md">
      <label>Password lama<input type="password" name="current" required autoComplete="current-password" className={field} /></label>
      <label>Password baru<input type="password" name="next" required minLength={12} maxLength={72} autoComplete="new-password" className={field} /></label>
      <label>Ulangi password baru<input type="password" name="repeat" required minLength={12} maxLength={72} autoComplete="new-password" className={field} /></label>
      <button disabled={busy} className="rounded-lg bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? <ButtonSpinner /> : "Simpan password"}</button>
      {msg && <p role="status">{msg}</p>}
    </form>
  </Card>;
}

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
        <CardTitle title="Tampilan" hint="Pilih mode terang atau gelap." right={<ThemeToggle />} />
      </Card>
      <ChangePassword />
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