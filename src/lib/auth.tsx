import { createContext, ReactNode, useContext, useState } from "react";
import { Role, User } from "./types";
interface Ctx { user: User | null; login: (name: string, role: Role) => void; setRole: (r: Role) => void; logout: () => void }
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);
// Tahap 2: ganti dengan Supabase Auth; role dibaca dari tabel profil.
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  return <AuthCtx.Provider value={{ user, login: (name, role) => setUser({ name, role }), setRole: (role) => setUser((u) => (u ? { ...u, role } : u)), logout: () => setUser(null) }}>{children}</AuthCtx.Provider>;
}
