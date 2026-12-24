import { createClient } from "@supabase/supabase-js";
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
// Tanpa env, aplikasi berjalan dalam mode demo (data contoh). Jangan pernah memakai service_role key di frontend.
export const demoMode = !url || !key;
export const supabase = demoMode ? null : createClient(url!, key!, { auth: { experimental: { passkey: true } } });