import { createContext, ReactNode, useContext, useEffect, useState } from "react";
import { demoMode, supabase } from "./supabase";
import { Role, User } from "./types";
interface Ctx {
  user: User | null; loading: boolean; demo: boolean;
  login: (name: string, role: Role) => void;
  signIn: (email: string, password: string, expected: Role) => Promise<string | null>;
  setRole: (r: Role) => void; logout: () => void;
}
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);
const ROLE: Record<string, Role> = { owner: "Owner", admin: "Admin", staf: "Staf" };
async function loadUser(id: string, email?: string): Promise<User | null> {
  const { data } = await supabase!.from("profiles").select("full_name, role").eq("id", id).single();
  return data ? { name: data.full_name || email || "Pengguna", role: ROLE[data.role] ?? "Staf" } : null;
}
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(!demoMode);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(async ({ data }) => {
      const s = data.session;
      setUser(s ? await loadUser(s.user.id, s.user.email ?? undefined) : null);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") setUser(null); });
    return () => sub.subscription.unsubscribe();
  }, []);
  const signIn = async (email: string, password: string, expected: Role) => {
    if (!supabase) return "Supabase belum dikonfigurasi.";
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return "Email atau password salah.";
    const u = await loadUser(data.user.id, data.user.email ?? undefined);
    if (!u) return "Profil pengguna tidak ditemukan. Hubungi Owner.";
    if (u.role !== expected) { await supabase.auth.signOut(); return `Akun ini terdaftar sebagai ${u.role}, bukan ${expected}.`; }
    setUser(u); return null;
  };
  const logout = async () => { if (supabase) await supabase.auth.signOut(); setUser(null); };
  return (
    <AuthCtx.Provider value={{ user, loading, demo: demoMode, signIn, logout,
      login: (name, role) => setUser({ name, role }),
      setRole: (role) => setUser((u) => (u ? { ...u, role } : u)) }}>{children}</AuthCtx.Provider>
  );
}