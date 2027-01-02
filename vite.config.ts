import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { env as processEnv } from "node:process";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "VITE_");
  if (Object.keys(env).some(name => /^VITE_.*(?:GATE|BACKEND.*SECRET)/i.test(name))) {
    throw new Error("Konfigurasi backend gate tidak boleh memakai prefix VITE_.");
  }
  // Fail before Vite serializes any privileged Supabase key into browser assets.
  for (const value of Object.values(env)) {
    if (value.startsWith("sb_secret_")) throw new Error("Secret Supabase ditemukan dalam konfigurasi frontend.");
    if (value.startsWith("eyJ")) {
      let role;
      try { role = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString()).role; }
      catch { continue; }
      if (role === "service_role") throw new Error("Service role key ditemukan dalam konfigurasi frontend.");
    }
  }
  return {
    plugins: [react(), tailwindcss()],
    server: {
      proxy: {
        "/api": {
          target: processEnv.STOCKPILOT_BACKEND_TARGET?.trim() || "http://127.0.0.1:8001",
          changeOrigin: true,
        },
      },
    },
  };
});
