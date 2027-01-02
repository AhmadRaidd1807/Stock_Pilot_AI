import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL?.trim() ?? "";
const key = import.meta.env.VITE_SUPABASE_ANON_KEY?.trim() ?? "";

function checkConfiguration(): string {
  const project = /^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/.exec(url);
  const local = import.meta.env.DEV && /^http:\/\/(localhost|127\.0\.0\.1):[0-9]{1,5}\/?$/.test(url);
  if (!project && !local) return "Periksa VITE_SUPABASE_URL. Gunakan Project API URL dari Supabase.";
  if (!key) return "VITE_SUPABASE_ANON_KEY belum diisi.";
  if (/^sb_publishable_[a-zA-Z0-9_-]+$/.test(key)) return "";
  try {
    const payload = JSON.parse(atob(key.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    if (payload.role === "anon") {
      return project && payload.ref && payload.ref !== project[1] ? "Anon key dan URL berasal dari project berbeda." : "";
    }
  } catch { /* Report configuration errors without echoing credentials. */ }
  return "Format VITE_SUPABASE_ANON_KEY tidak valid. Gunakan publishable key atau legacy anon key dari project yang sama.";
}

export const configError = checkConfiguration();
export const supabase = configError ? null : createClient(url, key, {
  auth: { experimental: { passkey: true } },
  global: {
    fetch: (input, init) => {
      const target = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
      if (target.pathname === "/rest/v1" || target.pathname.startsWith("/rest/v1/")) {
        return Promise.reject(new Error("Akses database bisnis harus melalui backend StockPilot."));
      }
      const timeout = AbortSignal.timeout(15000);
      return fetch(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, timeout]) : timeout });
    }
  }
});
export const supportsPasskeys = window.isSecureContext && typeof window.PublicKeyCredential !== "undefined";
