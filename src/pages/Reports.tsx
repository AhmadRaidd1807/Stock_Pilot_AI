import { FormEvent, useEffect, useMemo, useState } from "react";
import { Badge, Card, CardTitle, Modal, Skeleton } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { rupiah } from "../lib/format";

type Row = Record<string, unknown> & { id?: string };
type Preset = { id: string; name: string; type: string; period: string; note: string };

const STORAGE = "stockpilot.report-presets";
const TYPES = ["Ringkasan penjualan", "Stok rendah", "Pergerakan stok", "Nilai persediaan"];
const PERIODS = [
  { value: "7", label: "7 hari" },
  { value: "30", label: "30 hari" },
  { value: "90", label: "90 hari" },
  { value: "all", label: "Semua" },
];

function loadPresets(): Preset[] {
  try { const raw = localStorage.getItem(STORAGE); if (raw) return JSON.parse(raw) as Preset[]; } catch { /* abaikan */ }
  return [{ id: "p1", name: "Stok kritis mingguan", type: "Stok rendah", period: "7", note: "Pantau produk yang perlu di-restock." }];
}
function savePresets(items: Preset[]) { try { localStorage.setItem(STORAGE, JSON.stringify(items)); } catch { /* abaikan */ } }

function inPeriod(dateValue: unknown, period: string) {
  if (period === "all") return true;
  const d = new Date(String(dateValue ?? ""));
  if (Number.isNaN(d.getTime())) return true;
  const days = Number(period);
  const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days);
  return d >= cutoff;
}

function toCsv(rows: Record<string, unknown>[]) {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  return [cols.join(","), ...rows.map((r) => cols.map((c) => esc(r[c])).join(","))].join("\n");
}
function download(name: string, rows: Record<string, unknown>[]) {
  const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8;" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export default function Reports() {
  const {user} = useAuth();
  const showCost = user?.role === "Owner" || user?.role === "Admin";
  const types = TYPES.filter(t => showCost || t !== "Nilai persediaan");
  const [period, setPeriod] = useState("30");
  const [type, setType] = useState(TYPES[0]);
  const [products, setProducts] = useState<Row[]>([]);
  const [sales, setSales] = useState<Row[]>([]);
  const [movements, setMovements] = useState<Row[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [presets, setPresets] = useState<Preset[]>(loadPresets);
  const [form, setForm] = useState<Preset | null>(null);

  useEffect(() => { savePresets(presets); }, [presets]);

  useEffect(() => {
    const c = new AbortController();
    setLoading(true); setError("");
    Promise.all([
      accountRequest<Row[]>("/products?limit=100", { signal: c.signal }),
      accountRequest<Row[]>("/sales?limit=100", { signal: c.signal }),
      accountRequest<Row[]>("/stock-movements?limit=100", { signal: c.signal }),
    ]).then(([p, s, m]) => {
      if (c.signal.aborted) return;
      setProducts(p); setSales(s); setMovements(m);
    }).catch((e) => { if (!c.signal.aborted) setError(e instanceof Error ? e.message : "Gagal memuat data laporan."); })
      .finally(() => { if (!c.signal.aborted) setLoading(false); });
    return () => c.abort();
  }, [attempt]);

  const filteredSales = useMemo(() => sales.filter((s) => inPeriod(s.sold_on ?? s.created_at, period)), [sales, period]);
  const filteredMoves = useMemo(() => movements.filter((m) => inPeriod(m.created_at, period)), [movements, period]);
  const lowStock = useMemo(() => products.filter((p) => {
    const stock = Number(p.stock ?? 0); const min = Number(p.min_stock ?? 0);
    return min > 0 && stock <= min;
  }), [products]);

  const totalSales = filteredSales.reduce((n, s) => n + Number(s.qty ?? 0) * Number(s.unit_price ?? 0), 0);
  const soldQty = filteredSales.reduce((n, s) => n + Number(s.qty ?? 0), 0);
  const inQty = filteredMoves.filter((m) => m.type === "in").reduce((n, m) => n + Number(m.qty ?? 0), 0);
  const outQty = filteredMoves.filter((m) => m.type === "out").reduce((n, m) => n + Number(m.qty ?? 0), 0);
  const inventoryValue = products.reduce((n, p) => n + Number(p.stock ?? 0) * Number(p.buy_price ?? 0), 0);

  const reportRows = useMemo(() => {
    if (type === "Stok rendah") return lowStock.map((p) => ({ nama: p.name, sku: p.sku, stok: p.stock, minimum: p.min_stock, status: Number(p.stock ?? 0) <= 0 ? "Habis" : "Rendah" }));
    if (type === "Pergerakan stok") return filteredMoves.map((m) => {
      const prod = m.products as Record<string, unknown> | undefined;
      return { tanggal: String(m.created_at ?? "").slice(0, 10), produk: prod?.name ?? m.product_id, jenis: m.type, qty: m.qty, alasan: m.reason ?? "" };
    });
    if (type === "Nilai persediaan") return products.map((p) => ({ nama: p.name, sku: p.sku, stok: p.stock, harga_beli: p.buy_price, nilai: Number(p.stock ?? 0) * Number(p.buy_price ?? 0) }));
    return filteredSales.map((s) => {
      const prod = s.products as Record<string, unknown> | undefined;
      const qty = Number(s.qty ?? 0); const price = Number(s.unit_price ?? 0);
      return { tanggal: String(s.sold_on ?? s.created_at ?? "").slice(0, 10), produk: prod?.name ?? s.product_id, qty, harga: price, total: qty * price };
    });
  }, [type, lowStock, filteredMoves, products, filteredSales]);

  function submitPreset(e: FormEvent) {
    e.preventDefault();
    if (!form) return;
    setPresets((prev) => {
      const i = prev.findIndex((p) => p.id === form.id);
      if (i >= 0) { const next = [...prev]; next[i] = form; return next; }
      return [form, ...prev];
    });
    setForm(null);
  }

  const openNew = () => setForm({ id: crypto.randomUUID(), name: "", type, period, note: "" });

  if (error) return <Card><p role="alert">{error}</p><button onClick={() => setAttempt(n => n + 1)}>Muat ulang laporan</button></Card>;
  if (loading) return <Skeleton variant="table" />;
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Laporan</h1>
          <p className="text-sm text-ink/60">Ringkasan penjualan, stok, dan pergerakan untuk membantu keputusan operasional toko.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => download(`laporan-${type.toLowerCase().replace(/\s+/g, "-")}.csv`, reportRows)} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold hover:-translate-y-0.5 transition">Ekspor CSV</button>
          <button onClick={openNew} className="rounded-full bg-teal px-4 py-2 text-sm font-semibold text-white hover:-translate-y-0.5 hover:shadow-md transition">+ Tambah laporan</button>
        </div>
      </div>

      <Card className="toolbar flex flex-wrap items-end gap-3">
        <label className="block text-sm font-semibold"><span className="mb-1 block">Jenis laporan</span>
          <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-xl border border-line bg-surface px-3 py-2 text-sm">
            {types.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold"><span className="mb-1 block">Periode</span>
          <select value={period} onChange={(e) => setPeriod(e.target.value)} className="rounded-xl border border-line bg-surface px-3 py-2 text-sm">
            {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
          </select>
        </label>
        <p className="pb-2 text-sm text-ink/55">Pratinjau memakai maksimal 100 baris per modul. CSV mencakup hasil filter pada sampel ini.</p>
      </Card>


      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <Card><div className="text-sm text-ink/55">Total penjualan</div><div className="mt-1 text-2xl font-extrabold text-teal">{rupiah(totalSales)}</div></Card>
        <Card><div className="text-sm text-ink/55">Item terjual</div><div className="mt-1 text-2xl font-extrabold">{soldQty}</div></Card>
        <Card><div className="text-sm text-ink/55">Stok masuk</div><div className="mt-1 text-2xl font-extrabold text-teal">{inQty}</div></Card>
        <Card><div className="text-sm text-ink/55">Stok keluar</div><div className="mt-1 text-2xl font-extrabold text-alert">{outQty}</div></Card>
        <Card><div className="text-sm text-ink/55">Produk stok rendah</div><div className="mt-1 text-2xl font-extrabold text-alert">{lowStock.length}</div></Card>
        {showCost && <Card><div className="text-sm text-ink/55">Nilai persediaan</div><div className="mt-1 text-2xl font-extrabold">{rupiah(inventoryValue)}</div></Card>}
      </div>

      <div className="grid gap-5 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardTitle title={type} hint={`Menampilkan ${reportRows.length} baris.`} />
          {!reportRows.length ? <p className="py-8 text-center text-sm text-ink/50">Belum ada data untuk laporan ini.</p> : (
            <div className="overflow-auto">
              <table className="w-full whitespace-nowrap text-left text-sm">
                <thead className="text-xs uppercase text-ink/45"><tr>{Object.keys(reportRows[0]).map((k) => <th key={k} className="px-3 pb-3">{k.replace(/_/g, " ")}</th>)}</tr></thead>
                <tbody>{reportRows.map((r, i) => (
                  <tr key={i} className="border-t border-ink/10">
                    {Object.entries(r).map(([k, v]) => <td key={k} className="px-3 py-2.5">{k.includes("harga") || k === "total" || k === "nilai" ? rupiah(Number(v)) : String(v ?? "-")}</td>)}
                  </tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </Card>

        <Card>
          <CardTitle title="Preset laporan" hint="Simpan konfigurasi laporan yang sering dipakai." />
          <div className="space-y-3">
            {presets.filter(p => types.includes(p.type)).map((p) => (
              <button key={p.id} onClick={() => { setType(p.type); setPeriod(p.period); }} className="w-full rounded-xl border border-line bg-surface-soft/70 p-3 text-left hover:border-teal/40 dark:bg-white/5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{p.name}</p>
                  <Badge tone="mute">{PERIODS.find((x) => x.value === p.period)?.label ?? p.period}</Badge>
                </div>
                <p className="mt-1 text-sm text-ink/55">{p.type}</p>
                {p.note && <p className="mt-1 text-xs text-ink/45">{p.note}</p>}
              </button>
            ))}
            {!presets.length && <p className="text-sm text-ink/50">Belum ada preset.</p>}
          </div>
        </Card>
      </div>

      {form && (
        <Modal title="Tambah preset laporan" onClose={() => setForm(null)}>
          <form onSubmit={submitPreset} className="grid gap-4">
            <label className="block text-sm font-semibold"><span className="mb-1 block">Nama laporan</span>
              <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm" placeholder="Contoh: Stok kritis mingguan" />
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Jenis laporan</span>
              <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm">
                {types.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Periode default</span>
              <select value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm">
                {PERIODS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
              </select>
            </label>
            <label className="block text-sm font-semibold"><span className="mb-1 block">Catatan</span>
              <textarea value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} rows={3} className="block w-full rounded-xl border border-line bg-surface px-3.5 py-2.5 text-sm" />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setForm(null)} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold">Batal</button>
              <button type="submit" className="rounded-full bg-teal px-5 py-2 text-sm font-semibold text-white">Simpan laporan</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
