import { Select } from "./SearchCombobox";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { Badge, Card, CardTitle, ReloadButton, Skeleton } from "./ui";

type Settings = {
  timezone: string; monitoring_enabled: boolean; expiry_warning_days: number; max_attempts: number;
  ai_daily_limit: number; ai_used: number; ai_used_on: string | null; last_tick_at: string | null;
};
type Run = {
  id: string; name: string; trigger: "jadwal" | "manual"; status: "queued" | "retry" | "succeeded" | "failed";
  attempts: number; summary: string | null; error: string | null; created_at: string;
};
const STATUS = { queued: ["warn", "Antre"], retry: ["warn", "Akan diulang"], succeeded: ["ok", "Berhasil"], failed: ["bad", "Gagal"] } as const;
const ZONES = [["Asia/Jakarta", "WIB"], ["Asia/Makassar", "WITA"], ["Asia/Jayapura", "WIT"]];
const field = "block w-full rounded-xl border border-line bg-surface px-3 py-2 text-sm disabled:opacity-60";

export default function AutomationPanel({ version }: { version: number }) {
  const { user } = useAuth();
  const owner = user?.role === "Owner";
  const [settings, setSettings] = useState<Settings | null>(null);
  const [runs, setRuns] = useState<Run[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const [s, r] = await Promise.all([
        accountRequest<Settings>("/automation/settings"),
        accountRequest<Run[]>("/automation/runs?limit=20"),
      ]);
      setSettings(s); setRuns(r);
    } catch (e) { setError(e instanceof Error ? e.message : "Data otomasi gagal dimuat."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load, version]);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setBusy(true); setError(""); setSaved(false);
    const { timezone, monitoring_enabled, expiry_warning_days, max_attempts, ai_daily_limit } = settings;
    try {
      setSettings(await accountRequest<Settings>("/automation/settings", { method: "PATCH", body: JSON.stringify({ timezone, monitoring_enabled, expiry_warning_days, max_attempts, ai_daily_limit }) }));
      setSaved(true);
    } catch (err) { setError(err instanceof Error ? err.message : "Pengaturan gagal disimpan."); }
    finally { setBusy(false); }
  }
  async function retry(id: string) {
    setBusy(true); setError("");
    try { await accountRequest(`/automation/runs/${id}/retry`, { method: "POST" }); await load(); }
    catch (err) { setError(err instanceof Error ? err.message : "Gagal mengulang tugas."); }
    finally { setBusy(false); }
  }
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => { setSaved(false); setSettings((s) => s && { ...s, [k]: v }); };
  const number = (k: "expiry_warning_days" | "max_attempts" | "ai_daily_limit", label: string, min: number, max: number) => settings && (
    <label className="block text-sm font-semibold"><span className="mb-1 block">{label}</span>
      <input type="number" required min={min} max={max} disabled={!owner} value={settings[k]} onChange={(e) => set(k, Number(e.target.value))} className={field} />
    </label>
  );
  // pg_cron berjalan tiap 5 menit; lebih dari 15 menit diam berarti belum aktif atau berhenti.
  const idle = settings && (!settings.last_tick_at || Date.now() - Date.parse(settings.last_tick_at) > 15 * 60000);

  if (loading) return <Skeleton variant="table" />;
  return (
    <div className="space-y-5">
      {error && <p role="alert" className="rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}
      {idle && <p role="status" className="rounded-xl bg-signal/20 px-4 py-3 text-sm">Penjadwal otomatis belum aktif atau berhenti. Aktifkan lewat <code>019_automation_cron.sql</code> di Supabase.</p>}
      <Card>
        <CardTitle title="Riwayat eksekusi" hint="20 tugas terakhir." right={<ReloadButton onClick={() => void load()} />} />
        <ul className="divide-y divide-line">
          {runs.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge><span className="font-semibold">{r.name}</span></div>
                <p className="mt-1 break-words text-sm text-ink/60">{r.error || r.summary}</p>
                <p className="text-xs text-ink/45">{new Date(r.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })} · {r.trigger} · percobaan {r.attempts}</p>
              </div>
              {r.status === "failed" && <button onClick={() => void retry(r.id)} disabled={busy} className="shrink-0 rounded-full bg-teal/10 px-3 py-1.5 text-sm font-semibold text-teal disabled:opacity-50">Coba lagi</button>}
            </li>
          ))}
          {!runs.length && <li className="py-6 text-center text-sm text-ink/50">Belum ada tugas yang dijalankan.</li>}
        </ul>
      </Card>
      {settings && (
        <Card>
          <CardTitle title="Pengaturan otomasi" hint={owner ? "Berlaku untuk seluruh toko." : "Hanya Owner yang dapat mengubah."} />
          <form onSubmit={(e) => void save(e)} className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm font-semibold"><span className="mb-1 block">Zona waktu</span>
              <Select aria-label="Zona waktu otomasi" disabled={!owner} value={settings.timezone} onChange={(e) => set("timezone", e.target.value)} className={field.replace("block ", "")}>
                {ZONES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Select>
            </label>
            {number("expiry_warning_days", "Peringatan kedaluwarsa (hari)", 1, 365)}
            {number("max_attempts", "Maksimal percobaan", 1, 5)}
            {number("ai_daily_limit", "Batas ringkasan AI per hari", 0, 50)}
            <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
              <input type="checkbox" disabled={!owner} checked={settings.monitoring_enabled} onChange={(e) => set("monitoring_enabled", e.target.checked)} className="size-4 accent-teal" />
              Pantau stok, kedaluwarsa, dan anomali tiap 5 menit
            </label>
            {owner && <div className="flex items-center justify-end gap-3 sm:col-span-2">
              {saved && <span role="status" className="text-sm text-teal">Tersimpan</span>}
              <button type="submit" disabled={busy} className="rounded-full bg-teal px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">Simpan pengaturan</button>
            </div>}
          </form>
        </Card>
      )}
    </div>
  );
}