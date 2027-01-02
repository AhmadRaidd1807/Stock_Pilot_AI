import { cleanupPush } from "./webPush";
import { createContext, ReactNode, useContext, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";
import { Role, User } from "./types";

interface Context {
  user: User | null;
  loading: boolean;
  error: string;
  signIn: (email: string, password: string) => Promise<string | null>;
  logout: () => Promise<void>;
}
const AuthCtx = createContext<Context>(null!);
export const useAuth = () => useContext(AuthCtx);
const IDLE_LIMIT = 15 * 60 * 1000;
// Disimpan di localStorage supaya semua tab berbagi waktu aktivitas terakhir.
const ACTIVITY_KEY = "stockpilot-last-activity";
const roles = new Map<string, Role>([["owner", "Owner"], ["admin", "Admin"], ["staf", "Staf"]]);

function loginError(error: { code?: string; message: string; status?: number }) {
  if (/invalid api key|invalid_api_key/i.test(error.message + " " + error.code)) return "Konfigurasi koneksi Supabase tidak valid. Periksa kecocokan URL dan key.";
  if (error.code === "user_banned" || /banned/i.test(error.message)) return "Akun ini sudah di-banned. Hubungi Admin.";
  if (error.code === "email_not_confirmed") return "Email belum dikonfirmasi.";
  if (error.code === "invalid_credentials" || /invalid login credentials/i.test(error.message)) return "Email atau password salah.";
  if (error.status === 429) return "Terlalu banyak percobaan. Coba lagi nanti.";
  if (!error.status || error.status >= 500) return "Tidak dapat menghubungi layanan login. Coba lagi.";
  return "Supabase menolak permintaan login. Periksa status akun.";
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(Boolean(supabase));
  const [error, setError] = useState("");
  // Supabase mengulang SIGNED_IN setiap tab aktif lagi. Profil yang sama tidak perlu layar muat.
  const loaded = useRef<string | null>(null);
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let version = 0;
    const restoreTimer = window.setTimeout(() => {
      setLoading(false);
      setError("Pemeriksaan sesi belum selesai. Coba masuk kembali.");
    }, 20000);
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      const request = ++version;
      clearTimeout(restoreTimer);
      if (!session) {
        void cleanupPush(false).catch(() => {});
        loaded.current = null;
        try { localStorage.removeItem(ACTIVITY_KEY); } catch { /* storage diblokir */ }
        setUser(null);
        setLoading(false);
        return;
      }
      if ((_event === "SIGNED_IN" || _event === "INITIAL_SESSION") && loaded.current !== session.user.id) setLoading(true);
      // Run after the auth callback releases the SDK session lock.
      setTimeout(async () => {
        if (request !== version) return;
        try {
          const result = await client.from("profiles").select("full_name,role").eq("id", session.user.id).maybeSingle();
          if (request !== version) return;
          const role = roles.get(result.data?.role);
          // Gangguan sesaat saat kembali ke tab tidak boleh mengeluarkan pengguna.
          if (result.error && result.status !== 401 && loaded.current === session.user.id) return;
          if (result.error || !result.data || !role) {
            loaded.current = null;
            setUser(null);
            setError(result.status === 401 ? "Sesi telah berakhir. Masuk kembali." :
              result.error ? "Gagal membaca profil. Periksa koneksi dan izin akses." :
              !result.data ? "Profil pengguna tidak ditemukan. Hubungi Admin." : "Role pengguna tidak dikenali. Hubungi Admin.");
            return;
          }
          loaded.current = session.user.id;
          setUser({ id: session.user.id, name: result.data.full_name || session.user.email || "Pengguna", role });
          setError("");
        } catch {
          if (request !== version || loaded.current === session.user.id) return;
          setUser(null);
          setError("Profil gagal diverifikasi. Periksa koneksi atau hubungi Admin, lalu masuk kembali.");
        } finally {
          if (request === version) setLoading(false);
        }
      }, 0);
      setUser(previous => previous?.id === session.user.id ? previous : null);
    });
    return () => { clearTimeout(restoreTimer); version++; data.subscription.unsubscribe(); };
  }, []);
  // Keluar otomatis kalau tidak ada aktivitas, termasuk saat aplikasi dibuka lagi.
  useEffect(() => {
    if (!supabase || !user?.id) return;
    let last = Date.now(), done = false;
    const read = () => { try { return Number(localStorage.getItem(ACTIVITY_KEY)) || last; } catch { return last; } };
    const write = () => { last = Date.now(); try { localStorage.setItem(ACTIVITY_KEY, String(last)); } catch { /* storage diblokir */ } };
    const check = () => {
      if (done || Date.now() - read() < IDLE_LIMIT) return false;
      done = true;
      void logout().then(() => setError("Kamu keluar otomatis karena tidak aktif 15 menit. Masuk kembali."));
      return true;
    };
    const active = () => { if (!check() && !done && Date.now() - read() > 5000) write(); };
    const saved = (() => { try { return localStorage.getItem(ACTIVITY_KEY); } catch { return null; } })();
    if (!saved || !check()) write();
    const events = ["pointerdown", "pointermove", "keydown", "scroll", "touchstart"];
    events.forEach(name => window.addEventListener(name, active, { capture: true, passive: true }));
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 30000);
    return () => {
      events.forEach(name => window.removeEventListener(name, active, { capture: true }));
      document.removeEventListener("visibilitychange", check);
      clearInterval(timer);
    };
  }, [user?.id]);
  async function signIn(email: string, password: string) {
    if (!supabase) return "Konfigurasi Supabase belum lengkap.";
    setError("");
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      return error ? loginError(error) : null;
    } catch { return "Layanan login tidak dapat dihubungi."; }
  }
  async function logout() {
    // Push cleanup must never prevent sign-out, even if the network is unavailable.
    await Promise.race([cleanupPush().catch(() => {}), new Promise(resolve => setTimeout(resolve, 5000))]);
    try {
      const result = await supabase?.auth.signOut({ scope: "local" });
      if (result?.error) throw result.error;
      setUser(null);
    } catch { setError("Gagal keluar. Periksa koneksi lalu coba lagi."); }
  }
  return <AuthCtx.Provider value={{ user, loading, error, signIn, logout }}>{children}</AuthCtx.Provider>;
}