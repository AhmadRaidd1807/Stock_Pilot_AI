import PushSettings from "../components/PushSettings";
import { FormEvent, InputHTMLAttributes, useEffect, useState } from "react";
import { Card, CardTitle, ButtonSpinner, Modal } from "../components/ui";
import ThemeToggle from "../components/ThemeToggle";
import { supportsPasskeys, supabase } from "../lib/supabase";
import { biometricMethods as methods } from "../lib/device";

type Passkey = { id: string; friendly_name?: string; created_at: string };

// Kolom password dengan tombol mata, supaya salah ketik bisa dicek.
function PasswordInput(props: InputHTMLAttributes<HTMLInputElement>) {
  const [show, setShow] = useState(false);
  return <span className="relative mt-1 block">
    <input {...props} type={show ? "text" : "password"} autoCapitalize="none" spellCheck={false} className="block w-full rounded-lg border border-line bg-surface py-2 pl-3 pr-11" />
    <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Sembunyikan password" : "Tampilkan password"} className="absolute inset-y-0 right-0 grid w-11 place-items-center text-ink/55 hover:text-ink">
      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" />
        {!show && <path d="M4 4l16 16" />}
      </svg>
    </button>
  </span>;
}

// Password dicek ulang sebelum aksi sensitif, supaya orang yang meminjam perangkat tidak bisa melakukannya.
async function verifyPassword(password: string) {
  if (!supabase) throw new Error("Layanan belum tersedia.");
  const email = (await supabase.auth.getUser()).data.user?.email;
  if (!email) throw new Error("Sesi berakhir. Masuk kembali.");
  if ((await supabase.auth.signInWithPassword({ email, password })).error) throw new Error("Password salah atau tidak bisa diperiksa.");
}

function ConfirmPassword({ title, hint, action, danger, onClose, onConfirmed }: {
  title: string; hint: string; action: string; danger?: boolean; onClose: () => void; onConfirmed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const password = String(new FormData(event.currentTarget).get("password"));
    setBusy(true);
    setMsg("");
    try {
      await verifyPassword(password);
      onConfirmed();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Verifikasi gagal.");
      setBusy(false);
    }
  }

  return <Modal narrow title={title} onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={submit} className="grid gap-3 text-sm">
      <p className="text-ink/70">{hint}</p>
      <label>Password<PasswordInput name="password" required autoComplete="current-password" /></label>
      {msg && <p role="alert" className="text-alert">{msg}</p>}
      <button disabled={busy} className={`rounded-lg px-4 py-2 font-semibold text-white disabled:opacity-50 ${danger ? "bg-alert" : "bg-teal"}`}>{busy ? <ButtonSpinner /> : action}</button>
    </form>
  </Modal>;
}

function ChangePassword() {
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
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
      await verifyPassword(current);
      if ((await supabase.auth.updateUser({ password: next })).error) throw new Error("Password baru ditolak. Coba yang lebih kuat.");
      form.reset();
      setOpen(false);
      setDone(true);
    } catch (e) {
      setMsg(e instanceof Error ? e.message : "Password gagal diganti.");
    } finally {
      setBusy(false);
    }
  }

  function show() { setMsg(""); setDone(false); setOpen(true); }
  // Selagi disimpan, popup tidak bisa ditutup supaya hasilnya tetap terlihat.
  function close() { if (!busy) setOpen(false); }

  return <Card className="mb-5">
    <CardTitle title="Ganti password" hint="Perbarui password akunmu biar tetap aman."
      right={<button type="button" onClick={show} className="shrink-0 rounded-lg bg-teal px-4 py-2 text-sm font-semibold text-white">Ganti</button>} />
    {done && <p role="status" className="text-sm text-teal">Password berhasil diganti.</p>}
    {open && <Modal narrow title="Ganti password" onClose={close}>
      <form onSubmit={submit} className="grid gap-3 text-sm">
        <p className="text-ink/55">Minimal 12 karakter.</p>
        <label>Password lama<PasswordInput name="current" required autoComplete="current-password" /></label>
        <label>Password baru<PasswordInput name="next" required minLength={12} maxLength={72} autoComplete="new-password" /></label>
        <label>Ulangi password baru<PasswordInput name="repeat" required minLength={12} maxLength={72} autoComplete="new-password" /></label>
        {msg && <p role="alert" className="text-alert">{msg}</p>}
        <button disabled={busy} className="rounded-lg bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? <ButtonSpinner /> : "Simpan password"}</button>
      </form>
    </Modal>}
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

  // Aksi passkey yang menunggu verifikasi password. Tanpa id berarti daftar baru.
  const [pending, setPending] = useState<{ id?: string } | null>(null);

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
      <PushSettings />
      <ChangePassword />
      <Card>
        <CardTitle title="Face ID & biometrik" hint="Masuk pakai wajah, sidik jari, atau PIN perangkat." />
        {keys.map((k) => (
          <div key={k.id} className="flex items-center justify-between border-t border-line py-3 text-sm">
            <span>{k.friendly_name || "Perangkat"} <span className="text-ink/55">({new Date(k.created_at).toLocaleDateString("id-ID")})</span></span>
            <button onClick={() => setPending({ id: k.id })} disabled={busy} className="font-semibold text-alert">Hapus</button>
          </div>
        ))}
        <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          {methods.map(label => <button key={label} onClick={() => setPending({})} disabled={!available || busy} className="w-full rounded-lg sm:w-auto sm:min-w-56 bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">
            {busy ? <ButtonSpinner /> : label}
          </button>)}
        </div>
        <p className="mt-3 text-sm text-ink/60">Cukup daftar sekali per perangkat. Jendela sistem yang muncul menentukan wajah, sidik jari, atau PIN, sesuai yang sudah diatur di perangkat.</p>
        {!available && <p className="mt-3 text-sm text-ink/60">Perangkat ini belum punya biometrik atau kunci layar yang bisa dipakai.</p>}
        {msg && <p role="status" className="mt-3 text-sm">{msg}</p>}
      </Card>
      {pending && <ConfirmPassword
        title={pending.id ? "Hapus passkey?" : "Verifikasi dulu"}
        hint={pending.id ? "Perangkat ini tidak bisa lagi dipakai masuk. Masukkan password untuk menghapusnya." : "Masukkan password sebelum mendaftarkan wajah atau sidik jari."}
        action={pending.id ? "Hapus passkey" : "Lanjutkan"}
        danger={!!pending.id}
        onClose={() => setPending(null)}
        onConfirmed={() => { setPending(null); void updateKey(pending.id); }} />}
    </div>
  );
}