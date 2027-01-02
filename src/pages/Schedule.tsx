import { Select } from "../components/SearchCombobox";
import { FormEvent, useEffect, useState } from "react";
import { Badge, Card, CardTitle, Modal, Skeleton, confirmDialog } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import AutomationPanel from "../components/AutomationPanel";
import { useAuth } from "../lib/auth";

type Freq = "harian" | "mingguan" | "bulanan";
type ApiJob = {
  id: string;
  name: string;
  task_type: string;
  frequency: Freq;
  run_time: string;
  run_day: string | null;
  active: boolean;
  last_run_at: string | null;
  note: string | null;
};
type Job = {
  id: string;
  name: string;
  type: string;
  freq: Freq;
  time: string;
  day: string;
  active: boolean;
  lastRun: string;
  note: string;
};

const TYPES = [
  "Cek stok rendah",
  "Peringatan kedaluwarsa batch",
  "Ringkasan penjualan",
  "Buat draft PO otomatis",
  "Rekap pergerakan stok",
  "Deteksi anomali stok",
  "Briefing harian",
  "Ringkasan bisnis mingguan",
];
const DAYS = ["Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu", "Minggu"];

const empty = (): Job => ({ id: "", name: "", type: TYPES[0], freq: "harian", time: "08:00", day: "Senin", active: true, lastRun: "-", note: "" });

function fromApi(r: ApiJob): Job {
  return {
    id: r.id,
    name: r.name,
    type: r.task_type,
    freq: r.frequency,
    time: (r.run_time || "08:00").slice(0, 5),
    day: r.run_day || "Senin",
    active: r.active,
    lastRun: r.last_run_at ? new Date(r.last_run_at).toLocaleString("sv-SE", { timeZone: "Asia/Jakarta" }).slice(0, 16).replace("T", " ") : "-",
    note: r.note || "",
  };
}
function toApi(f: Job) {
  return {
    name: f.name.trim(),
    task_type: f.type,
    frequency: f.freq,
    run_time: f.time.length === 5 ? f.time + ":00" : f.time,
    run_day: f.freq === "harian" ? null : f.day,
    active: f.active,
    note: f.note.trim() || null,
  };
}

export default function Schedule() {
  const { user } = useAuth();
  const canEdit = user?.role !== "Staf";
  const [items, setItems] = useState<Job[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState<Job | null>(null);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState("");
  const [version, setVersion] = useState(0);
  const [filter, setFilter] = useState<"semua" | "aktif" | "nonaktif">("semua");

  async function load(quiet = false) {
    if (!quiet) setLoading(true);
    setError("");
    try {
      const rows = await accountRequest<ApiJob[]>("/schedules?limit=100");
      setItems(rows.map(fromApi));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal memuat jadwal.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => { void load(); }, []);

  const shown = items.filter((j) => filter === "semua" ? true : filter === "aktif" ? j.active : !j.active);
  const set = <K extends keyof Job>(k: K, v: Job[K]) => setForm((f) => f ? { ...f, [k]: v } : f);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setSaving(true);
    setError("");
    try {
      if (form.id) {
        const row = await accountRequest<ApiJob>("/schedules/" + form.id, { method: "PATCH", body: JSON.stringify(toApi(form)) });
        setItems((prev) => prev.map((x) => x.id === form.id ? fromApi(row) : x));
      } else {
        const row = await accountRequest<ApiJob>("/schedules", { method: "POST", body: JSON.stringify(toApi(form)) });
        setItems((prev) => [fromApi(row), ...prev]);
      }
      setForm(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menyimpan jadwal.");
    } finally {
      setSaving(false);
    }
  }
  async function remove(id: string) {
    if (!(await confirmDialog("Hapus jadwal ini?"))) return;
    setError("");
    try {
      await accountRequest<{ ok: boolean }>("/schedules/" + id, { method: "DELETE" });
      setItems((prev) => prev.filter((x) => x.id !== id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menghapus jadwal.");
    }
  }
  async function toggle(id: string) {
    const item = items.find((x) => x.id === id);
    if (!item) return;
    setError("");
    try {
      const row = await accountRequest<ApiJob>("/schedules/" + id, { method: "PATCH", body: JSON.stringify({ active: !item.active }) });
      setItems((prev) => prev.map((x) => x.id === id ? fromApi(row) : x));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal mengubah status jadwal.");
    }
  }
  async function runNow(id: string) {
    setError("");
    setRunning(id);
    try {
      const run = await accountRequest<{ status: string; error: string | null }>("/schedules/" + id + "/run", { method: "POST" });
      if (run.status !== "succeeded") setError("Tugas belum berhasil: " + (run.error || "lihat riwayat eksekusi."));
      await load(true);
      setVersion((v) => v + 1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Gagal menjalankan jadwal.");
    } finally {
      setRunning("");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Jadwal Otomatis</h1>
          <p className="text-sm text-ink/60">Tugas berjalan sendiri sesuai jadwal. Draft PO tetap menunggu persetujuan Owner.</p>
        </div>
        {canEdit && <button onClick={() => setForm(empty())} className="inline-flex items-center gap-2 rounded-full bg-teal px-4 py-2 text-sm font-semibold text-white hover:-translate-y-0.5 hover:shadow-md transition">+ Tambah jadwal</button>}
      </div>

      {error && <p role="alert" className="rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><div className="text-sm text-ink/55">Total jadwal</div><div className="mt-1 text-3xl font-extrabold">{loading ? "…" : items.length}</div></Card>
        <Card><div className="text-sm text-ink/55">Aktif</div><div className="mt-1 text-3xl font-extrabold text-teal">{loading ? "…" : items.filter((j) => j.active).length}</div></Card>
        <Card><div className="text-sm text-ink/55">Nonaktif</div><div className="mt-1 text-3xl font-extrabold text-ink/50">{loading ? "…" : items.filter((j) => !j.active).length}</div></Card>
      </div>

      <Card>
        <CardTitle title="Daftar jadwal" hint="Jadwal disimpan di Supabase dan bisa diakses lintas perangkat." right={
          <Select aria-label="Filter status jadwal" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)} className="rounded-xl border border-line bg-surface px-3 py-2 text-sm">
            <option value="semua">Semua</option>
            <option value="aktif">Aktif</option>
            <option value="nonaktif">Nonaktif</option>
          </Select>
        } />
        {loading ? <Skeleton variant="table" /> : <div className="space-y-3">
          {shown.map((j) => (
            <div key={j.id} className="flex flex-col gap-3 rounded-2xl border border-line bg-surface-soft/70 p-4 md:flex-row md:items-center md:justify-between dark:bg-white/5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold">{j.name}</p>
                  <Badge tone={j.active ? "ok" : "mute"}>{j.active ? "Aktif" : "Nonaktif"}</Badge>
                  <Badge tone="warn">{j.freq}</Badge>
                </div>
                <p className="mt-1 text-sm text-ink/60">{j.type} • {j.freq === "harian" ? `Setiap hari ${j.time}` : `Setiap ${j.day} ${j.time}`}</p>
                {j.note && <p className="mt-1 text-sm text-ink/55">{j.note}</p>}
                <p className="mt-2 text-xs text-ink/45">Terakhir berhasil dijalankan: {j.lastRun}</p>
              </div>
              {canEdit && <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-wrap">
                <button onClick={() => void toggle(j.id)} className="rounded-full border border-line bg-surface px-3 py-1.5 text-sm font-semibold">{j.active ? "Nonaktifkan" : "Aktifkan"}</button>
                <button onClick={() => void runNow(j.id)} disabled={!!running} className="rounded-full bg-teal/10 px-3 py-1.5 text-sm font-semibold text-teal disabled:opacity-50">{running === j.id ? "Menjalankan..." : "Jalankan sekarang"}</button>
                <button onClick={() => setForm(j)} className="rounded-full bg-teal/10 px-3 py-1.5 text-sm font-semibold text-teal">Edit</button>
                <button onClick={() => void remove(j.id)} className="rounded-full bg-alert/10 px-3 py-1.5 text-sm font-semibold text-alert">Hapus</button>
              </div>}
            </div>
          ))}
          {!shown.length && <p className="py-8 text-center text-sm text-ink/50">Belum ada jadwal pada filter ini.</p>}
        </div>}
      </Card>

      <AutomationPanel version={version} />

      {form && (
        <Modal title={form.id ? "Edit jadwal" : "Tambah jadwal"} onClose={() => { if (!saving) setForm(null); }}>
          <form onSubmit={(e) => void submit(e)} className="grid gap-4">
            <label className="block text-sm font-semibold"><span className="mb-1 block">Nama jadwal</span>
              <input required value={form.name} onChange={(e) => set("name", e.target.value)} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm outline-none focus:border-teal focus:ring-2 focus:ring-teal/20" placeholder="Contoh: Cek stok rendah harian" />
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Jenis tugas</span>
              <Select aria-label="Jenis tugas jadwal" value={form.type} onChange={(e) => set("type", e.target.value)} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm">
                {TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </Select>
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Frekuensi</span>
              <Select aria-label="Frekuensi jadwal" value={form.freq} onChange={(e) => set("freq", e.target.value as Freq)} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm">
                <option value="harian">Harian</option>
                <option value="mingguan">Mingguan</option>
                <option value="bulanan">Bulanan</option>
              </Select>
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Jam</span>
              <input type="time" required value={form.time} onChange={(e) => set("time", e.target.value)} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm" />
            </label>
            {form.freq !== "harian" && (
              <label className="block text-sm font-semibold"><span className="mb-1 block">{form.freq === "bulanan" ? "Hari pertama tiap bulan" : "Hari"}</span>
                <Select aria-label="Hari jadwal" value={form.day} onChange={(e) => set("day", e.target.value)} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm">
                  {DAYS.map((d) => <option key={d} value={d}>{d}</option>)}
                </Select>
              </label>
            )}
            <label className="block text-sm font-semibold"><span className="mb-1 block">Catatan</span>
              <textarea value={form.note} onChange={(e) => set("note", e.target.value)} rows={3} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm" placeholder="Tujuan atau penerima jadwal ini" />
            </label>
            <label className="flex items-center gap-2 text-sm font-semibold">
              <input type="checkbox" checked={form.active} onChange={(e) => set("active", e.target.checked)} className="size-4 accent-teal" />
              Aktifkan jadwal
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setForm(null)} disabled={saving} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold disabled:opacity-50">Batal</button>
              <button type="submit" disabled={saving} className="rounded-full bg-teal px-5 py-2 text-sm font-semibold text-white disabled:opacity-50">{saving ? "Menyimpan..." : "Simpan jadwal"}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}