import { supabase } from "./supabase";

export interface Account {
  id: string;
  full_name: string | null;
  role: "owner" | "admin" | "staf";
  created_at: string;
}

export async function accountRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error("Sesi berakhir. Masuk kembali.");
  const base = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, "");
  if (!base) throw new Error("VITE_API_URL belum diatur.");
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(base + path, {
    ...options,
    signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
    headers: {
      Authorization: "Bearer " + session.data.session.access_token,
      ...(options.body ? { "Content-Type": "application/json" } : {})
    }
  }).catch(() => { throw new Error(timeout.aborted ? "Waktu tunggu backend habis. Periksa daftar akun sebelum mencoba lagi." : "Backend tidak dapat dihubungi."); });
  const result = await response.json().catch(() => null);
  if (!response.ok || result === null) throw new Error(result?.detail || "API akun gagal merespons.");
  return result as T;
}
