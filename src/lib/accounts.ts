import { supabase } from "./supabase";

export class AccountRequestError extends Error {
  constructor(message: string, public status: number, public reason: "http" | "network" | "timeout" = "http") { super(message); this.name = "AccountRequestError"; }
}

export interface Account {
  id: string;
  full_name: string | null;
  role: "owner" | "admin" | "staf";
  created_at: string;
}

const httpErrors: Record<number, string> = {
  401: "Sesi tidak valid atau telah berakhir. Masuk kembali.",
  403: "Peran akun Anda tidak memiliki akses.",
  404: "Endpoint tidak ditemukan. Periksa VITE_API_URL dan versi backend.",
  409: "Permintaan bertentangan dengan data yang tersimpan.",
  422: "Data permintaan tidak valid.",
  500: "Terjadi kesalahan internal pada backend.",
  502: "Backend gagal mendapatkan respons yang valid dari Supabase.",
  503: "Layanan backend atau Supabase sementara tidak tersedia.",
};

export async function accountRequest<T>(path: string, options: RequestInit = {}, timeoutMs = 15000): Promise<T> {
  const session = await supabase?.auth.getSession();
  if (!session?.data.session) throw new Error("Sesi berakhir. Masuk kembali.");
  const base = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, "");
  if (!base) throw new Error("VITE_API_URL belum diatur.");
  const timeout = AbortSignal.timeout(timeoutMs);
  let response: Response;
  let result: unknown;
  try {
    response = await fetch(base + path, {
      ...options,
      signal: options.signal ? AbortSignal.any([timeout, options.signal]) : timeout,
      headers: {
        Authorization: "Bearer " + session.data.session.access_token,
        ...(options.body ? { "Content-Type": "application/json" } : {})
      }
    });
    const body = await response.text();
    try { result = JSON.parse(body); } catch { result = null; }
  } catch (error) {
    if (options.signal?.aborted) throw error;
    if (timeout.aborted) throw new AccountRequestError("Waktu tunggu backend habis. Periksa status sebelum mengulangi tindakan.", 0, "timeout");
    throw new AccountRequestError("Koneksi ke backend gagal. Periksa apakah FastAPI berjalan dan origin frontend diizinkan oleh CORS.", 0, "network");
  }
  if (!response.ok) {
    const detail = result && typeof result === "object" && "detail" in result ? result.detail : null;
    if (response.status === 404 && path.startsWith("/agent/runs")) {
      if (typeof detail === "string" && detail !== "Not Found") throw new Error(detail);
      throw new Error(`Rute Asisten AI (${path.split("?")[0]}) belum tersedia di backend aktif. Backend perlu dimuat ulang dengan versi terbaru.`);
    }
    // The API provides actionable domain errors for conflicts, validation and availability.
    const domainError = [403, 404, 409, 422, 500, 502, 503, 504].includes(response.status) && typeof detail === "string";
    throw new Error("HTTP " + response.status + " — " +
      (domainError ? detail : httpErrors[response.status] || "Permintaan API gagal."));
  }
  if (result === null) throw new Error("Respons API bukan JSON yang valid. Periksa alamat backend.");
  return result as T;
}
