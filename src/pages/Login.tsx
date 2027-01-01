import { Skeleton, ButtonSpinner } from "../components/ui";
import { FormEvent, ReactNode, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { configError, supportsPasskeys, supabase } from "../lib/supabase";
import ThemeToggle from "../components/ThemeToggle";

const field =
  "w-full rounded-xl border border-line bg-surface py-3 pl-11 pr-11 text-sm text-ink outline-none transition placeholder:text-ink/40 focus:border-teal focus:ring-2 focus:ring-teal/15";

const Icon = ({ children, className = "h-5 w-5" }: { children: ReactNode; className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export default function Login() {
  const { user, loading, error, signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [pw, setPw] = useState("");
  const [show, setShow] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [method, setMethod] = useState(false);
  // true = user baru saja login dari halaman ini, jadi tampilkan notifikasi dulu
  const [justLoggedIn, setJustLoggedIn] = useState(false);
  const navigate = useNavigate();
  if (user && !justLoggedIn) return <Navigate to="/" replace />;
  if (loading) return <Skeleton variant="login" />;
  if (user) return (
    <div className="grid min-h-dvh place-items-center p-6">
      <div role="alertdialog" aria-modal="true" aria-labelledby="ok-title" aria-describedby="ok-text" className="reveal w-full max-w-sm rounded-3xl border border-line bg-surface p-8 text-center shadow-xl">
        <div className="mx-auto grid size-14 place-items-center rounded-full bg-teal text-white">
          <Icon className="h-7 w-7"><path d="M5 13l4 4L19 7" /></Icon>
        </div>
        <h1 id="ok-title" className="mt-4 text-xl font-extrabold">Login berhasil</h1>
        <p id="ok-text" className="mt-2 text-sm text-ink/70">Anda masuk sebagai <b>{user.role}</b>.</p>
        <button autoFocus onClick={() => navigate("/", { replace: true })} className="mt-6 w-full rounded-2xl bg-teal py-3 font-semibold text-white">OK</button>
      </div>
    </div>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setJustLoggedIn(true); // dipasang sebelum signIn karena sesi bisa masuk lebih dulu
    try {
      const message = await signIn(email, pw);
      setErr(message);
      if (message) setJustLoggedIn(false);
    }
    catch { setErr("Layanan login tidak dapat dihubungi."); setJustLoggedIn(false); }
    finally { setBusy(false); }
  }

  async function biometricLogin() {
    if (!supabase) return;
    setMethod(true);
    setErr(null);
    setBusy(true);
    setJustLoggedIn(true);
    try {
      const { error } = await supabase.auth.signInWithPasskey();
      if (error) {
        setJustLoggedIn(false);
        setErr("Login biometrik gagal. Masuk pakai password, atau aktifkan biometrik di Pengaturan dulu.");
      }
    } catch { setJustLoggedIn(false); setErr("Perangkat gagal memproses passkey."); }
    finally { setBusy(false); setMethod(false); }
  }

  return (
    <div className="relative flex min-h-dvh flex-col bg-surface dark:bg-paper md:grid md:grid-cols-[1.05fr_1fr]">
      <div className="absolute right-4 top-4 z-20"><ThemeToggle /></div>
      {/* Sisi kiri: identitas & foto latar */}
      <section className="relative flex min-h-[28dvh] flex-col items-center justify-center overflow-hidden bg-[#22312a] p-7 text-center text-white sm:p-10 md:min-h-dvh lg:p-14">
        <img src="/login.jpg" alt="" className="absolute inset-0 h-full w-full object-cover object-bottom" />
        <div className="absolute inset-0 bg-gradient-to-br from-[#14231d]/88 via-[#1c3a2f]/72 to-[#22312a]/88" />
        <div className="relative z-10">
          <h1 className="font-serif text-4xl font-bold leading-tight sm:text-5xl lg:text-6xl">Stock<span className="text-[#d4ad76]">Pilot</span></h1>
          <p className="mx-auto mt-3 max-w-md text-base text-white/85 sm:text-lg">Stok rapi, rak nggak keburu kosong.</p>
        </div>
      </section>

      {/* Sisi kanan: form mengikuti tema */}
      <main className="grid flex-1 place-items-center bg-surface dark:bg-paper px-6 py-8 md:py-10 text-ink sm:px-10 md:px-12 lg:px-16">
        <div className="w-full max-w-sm">
          <div className="mb-8 text-center md:text-left">
            <span className="inline-grid size-11 place-items-center rounded-2xl bg-[#22312a] text-white shadow-md shadow-[#22312a]/20 dark:bg-teal dark:text-paper">
              <Icon className="size-5"><path d="M6 10h12v10H6zM8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" /></Icon>
            </span>
            <h2 className="mt-5 text-3xl font-extrabold tracking-tight">Masuk ke akun</h2>
            <p className="mt-1.5 text-sm text-ink/60">Belum punya akun? Hubungi Admin.</p>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <label className="relative block">
              <span className="sr-only">Email</span>
              <Icon className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/45">
                <path d="M3 6h18v12H3zM3 7l9 6 9-6" />
              </Icon>
              <input type="email" autoComplete="username" required placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} className={field} />
            </label>

            <div className="relative">
              <Icon className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/45">
                <path d="M6 10h12v10H6zM8.5 10V7.5a3.5 3.5 0 0 1 7 0V10" />
              </Icon>
              <input type={show ? "text" : "password"} aria-label="Password" autoComplete="current-password" required placeholder="Password" value={pw} onChange={(e) => setPw(e.target.value)} className={field} />
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Sembunyikan password" : "Tampilkan password"} className="absolute right-4 top-1/2 -translate-y-1/2 text-ink/45 transition hover:text-ink">
                <Icon className="h-4 w-4">
                  <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z" />
                  {!show && <path d="M4 4l16 16" />}
                </Icon>
              </button>
            </div>

            {(err || error) && <p role="alert" className="rounded-xl bg-alert/10 px-3 py-2 text-sm font-medium text-alert">{err || error}</p>}

            <button disabled={busy || !supabase} className="w-full rounded-xl bg-[#22312a] py-3.5 text-base font-semibold text-white shadow-lg shadow-[#22312a]/15 transition hover:bg-[#2f6b58] dark:bg-teal dark:text-paper dark:hover:bg-teal/85 disabled:opacity-50">
              {busy && !method ? <ButtonSpinner /> : "Masuk"}
            </button>
          </form>

          <div className="my-6 flex items-center gap-3 text-xs font-medium text-ink/45">
            <span className="h-px flex-1 bg-line" />atau<span className="h-px flex-1 bg-line" />
          </div>

          <button type="button" onClick={biometricLogin} disabled={!supabase || !supportsPasskeys || busy} className="flex w-full items-center justify-center gap-2 rounded-xl border border-line bg-surface py-3 text-sm font-semibold text-ink transition hover:border-teal hover:bg-surface-soft disabled:opacity-50">
            {method ? <ButtonSpinner /> : <>
              <Icon><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9v1.5M15 9v1.5M12 9v4h-1M9 15.5q3 2 6 0" /></Icon>
              <Icon><path d="M5 6.5a9 9 0 0 1 14 0M3.5 11a8.5 8.5 0 0 1 17 0v2.5M6 17c-.6-1.6-.5-3.6-.5-6a6.5 6.5 0 0 1 13 0c0 3 .2 5-.8 7.5M9 20c-1-2.5-.5-5.5-.5-9a3.5 3.5 0 0 1 7 0c0 4 0 7-1.5 10M12 11c0 4 .2 7-1 10" /></Icon>
              Masuk dengan Face ID / biometrik
            </>}
          </button>

          {!supabase && <p className="mt-4 text-center text-xs text-alert">{configError} Periksa .env.local lalu mulai ulang frontend.</p>}
          <p className="mt-8 text-center text-xs text-ink/45">StockPilot AI · Akses khusus tim toko</p>
        </div>
      </main>
    </div>
  );
}