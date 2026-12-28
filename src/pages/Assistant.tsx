import { FormEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, ButtonSpinner, Card, CardTitle } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
const formatMoney = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupiah = (value: number) => formatMoney.format(value);

interface Finding {
  product_id: string; name: string; sku: string; unit: string; stock: number; minimum: number;
  status: string; expired_units: number; near_expiry_units: number; batch_mismatch: boolean;
  recorded_units: number; observed_start: string | null; period_end: string; observed_days: number;
  coverage_verified: boolean; forecast_daily: string | null; ordered_remaining: number;
  draft_quantity: number; approved_unordered: number; supplier_id: string | null;
  supplier_name: string | null; configured_lead_days: number | null;
}
interface Candidate {
  product_id: string; name: string; supplier_id: string; quantity: number; moq: number;
  unit_cost: string; estimate: string; basis: "minimum_stock_gap" | "user_quantity" | "eligible_forecast";
}
interface ReceivedLead {
  supplier_id: string; observed_lead_time: {
    first: { count: number; average_days: string | null };
    complete: { count: number; average_days: string | null };
  };
}
interface Result {
  plan: { id: number; objective: string; status: string; summary: string }[];
  findings: Finding[]; suggestions: Candidate[]; held: { product_id: string | null; reason: string }[];
  warnings: string[]; budget: string | null; estimate: string | null; preview_available: boolean;
  matched_products: number | null; inventory_valuation: string | null; suppliers: ReceivedLead[]; supplier_names: Record<string,string>;
  movements: { product_id: string; type: "in" | "out" | "adjustment"; qty: number; created_at: string }[];
  movement_total: number | null;
  procurement: { created_from:string; created_through:string; orders:number; statuses:Record<string,number>; outstanding_approved_value:string } | null;
  revenue: { total: string; recorded_transactions: number; start: string; end: string } | null;
}
interface Draft { id: string; code: string; supplier_id: string; status: string }
interface Run {
  id: string; instruction: string; mode: "llm" | "simulasi"; created_at: string;
  answer: string | null; status: "running" | "waiting_approval" | "completed" | "failed";
  plan: string[]; steps: { tool: string; summary: string; ok: boolean }[]; result: Result | null; drafts: Draft[];
}
interface History { mode: string; draft_enabled: boolean; runs: Run[] }

const STATUS = {
  running: { label: "Berjalan", tone: "mute" },
  waiting_approval: { label: "Menunggu persetujuan", tone: "warn" },
  completed: { label: "Selesai", tone: "ok" },
  failed: { label: "Gagal", tone: "bad" },
} as const;
const BASIS = {
  minimum_stock_gap: "Selisih stok minimum dengan MOQ",
  user_quantity: "Kuantitas dari pengguna",
  eligible_forecast: "Prediksi memenuhi syarat",
};
const HINTS = [
  "Analisis kondisi persediaan", "Periksa stok rendah", "Periksa stok habis",
  "Periksa barang kedaluwarsa", "Ringkas penjualan tercatat", "Periksa pergerakan stok", "Analisis lead time pemasok dan PO outstanding",
  "Buat rencana pengadaan maksimal Rp500.000", "Periksa kualitas data forecasting",
];

export default function Assistant() {
  const { user } = useAuth();
  if (!user || (user.role !== "Owner" && user.role !== "Admin")) {
    return <p role="alert">Asisten tersedia untuk Owner dan Admin.</p>;
  }
  return <AgentWorkspace key={user.id + ":" + user.role} />;
}

function AgentWorkspace() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState("");
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [followUp, setFollowUp] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [review, setReview] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const active = useRef<AbortController | null>(null);
  const historyVersion = useRef(0);
  const run = runs.find(item => item.id === selected) ?? runs[0];

  useEffect(() => {
    const controller = new AbortController();
    const version = ++historyVersion.current;
    void accountRequest<History>("/agent/runs", { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setDraftEnabled(data.draft_enabled);
        if (version === historyVersion.current) setRuns(data.runs);
      })
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => () => active.current?.abort(), []);

  function message(error: unknown) {
    return error instanceof Error ? error.message : "Tugas gagal dijalankan.";
  }

  function saveRun(update: Run) {
    historyVersion.current++;
    setRuns(items => [update, ...items.filter(item => item.id !== update.id)].slice(0, 30));
    setSelected(update.id);
  }

  async function perform(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(label);
    setError("");
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy("");
    }
  }

  async function selectRun(id: string) {
    setSelected(id); setReview(null); setQuantities({});
    await perform("Memuat riwayat tugas", async signal => {
      const current = await accountRequest<Run>("/agent/runs/" + id, { signal });
      if (!signal.aborted) saveRun(current);
    });
  }

  async function send(instruction: string, items?: {product_id: string; quantity: number}[]) {
    const prior = run && ["completed","waiting_approval"].includes(run.status) && run.result ? run.id : undefined;
    await perform("Agen sedang menjalankan analisis", async signal => {
      const body = {
        instruction,
        ...(followUp && prior ? { follow_up_run_id: prior } : {}),
        ...(items?.length ? { items, ...(run?.result?.budget ? { budget: run.result.budget } : {}) } : {}),
      };
      const result = await accountRequest<Run>("/agent/runs", {
        method: "POST", body: JSON.stringify(body), signal,
      }, 75000);
      if (signal.aborted) return;
      saveRun(result); setText(""); setQuantities({}); setReview(null);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim().length >= 3) void send(text.trim());
  }

  function submitQuantities(event: FormEvent) {
    event.preventDefault();
    const items = Object.entries(quantities).filter(([, value]) => value.trim())
      .map(([product_id, value]) => ({ product_id, quantity: Number(value) }));
    if (items.length === 0 || items.length > 20 || items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100000)) {
      setError("Pilih 1–20 produk dan masukkan kuantitas bulat 1–100.000.");
      return;
    }
    void send("Siapkan preview dari kuantitas yang saya pilih.", items);
  }

  async function confirmDraft(supplier: string) {
    if (!run || !draftEnabled || review !== supplier) return;
    await perform("Memvalidasi ulang dan menyimpan draft", async signal => {
      const draft = await accountRequest<Draft>("/agent/runs/" + run.id + "/draft", {
        method: "POST", body: JSON.stringify({ supplier_id: supplier, action_id: run.id, confirm: true }), signal,
      }, 35000);
      if (!signal.aborted) {
        saveRun({ ...run, status: "waiting_approval", drafts: [...run.drafts.filter(item => item.id !== draft.id), draft] });
        setReview(null);
      }
    });
  }

  const result = run?.result;
  const groups = new Map<string, Candidate[]>();
  result?.suggestions.forEach(item => groups.set(item.supplier_id, [...(groups.get(item.supplier_id) ?? []), item]));
  const names = new Map(result?.findings.map(item => [item.product_id, item.name]));
  const suppliers = new Map<string, string>(Object.entries(result?.supplier_names ?? {}));
  result?.findings.forEach(item => {
    if (item.supplier_id && item.supplier_name) suppliers.set(item.supplier_id, item.supplier_name);
  });
  const canFollow = !!run && ["completed","waiting_approval"].includes(run.status) && !!result;

  return <div className="space-y-5">
    <header><h1 className="text-2xl font-extrabold">Asisten AI</h1><p className="text-ink/60">Analisis stok dan siapkan usulan pengadaan untuk ditinjau.</p></header>
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="task" className="block text-sm font-bold">Instruksi</label>
        <textarea id="task" rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)}
          placeholder="Contoh: analisis produk: beras, 30 hari" className="w-full rounded-lg border border-line bg-paper p-3" />
        <div className="flex flex-wrap gap-2">{HINTS.map(hint =>
          <button type="button" key={hint} disabled={!!busy} onClick={() => setText(hint)}
            className="rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-teal">{hint}</button>)}</div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          {canFollow && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={followUp} onChange={e => setFollowUp(e.target.checked)} /> Gunakan konteks hasil yang dipilih</label>}
          <button disabled={!!busy || text.trim().length < 3} className="rounded-lg bg-teal px-5 py-2.5 font-semibold text-white disabled:opacity-40">{busy ? <ButtonSpinner /> : "Jalankan analisis"}</button>
        </div>
      </form>
      {busy && <p role="status" className="mt-3 text-sm">{busy}</p>}
      {error && <p role="alert" className="mt-3 text-sm text-alert">{error}</p>}
    </Card>

    <div className="grid items-start gap-4 lg:grid-cols-3">
      {run && <Card className="min-w-0 space-y-4 lg:col-span-2">
        <CardTitle title="Hasil" hint={run.instruction} right={<Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>} />
        <p>{run.answer || "Hasil belum tersedia."}</p>
        {run.mode === "simulasi" && <p className="text-sm text-ink/60">Rencana lokal dengan data operasional.</p>}
        {result ? <>
          <details><summary className="cursor-pointer font-semibold">Rencana dan hasil langkah</summary>
            <ol className="list-decimal space-y-2 pl-5 text-sm">{result.plan.map(step => <li key={step.id}>
              {step.objective} <span className={step.status === "failed" ? "text-alert" : "text-ink/60"}>{step.summary}</span>
            </li>)}</ol></details>
          {result.warnings.map(warning => <p key={warning} className="text-sm text-ink/65">{warning}</p>)}
          {result.inventory_valuation !== null && <p className="text-sm">Nilai stok pada {result.findings.length} produk yang diperiksa: {rupiah(Number(result.inventory_valuation))}.</p>}
          {result.revenue && <p className="text-sm">Pendapatan tercatat {result.revenue.start} s.d. {result.revenue.end}: {rupiah(Number(result.revenue.total))} dari {result.revenue.recorded_transactions} transaksi.</p>}
          {result.procurement && <p className="text-sm">{result.procurement.orders} PO dibuat {result.procurement.created_from} s.d. {result.procurement.created_through}.
            PO diterima sebagian {result.procurement.statuses.approved_partially_received ?? 0}, lengkap {result.procurement.statuses.approved_received ?? 0}.
            Nilai sisa pengadaan disetujui {rupiah(Number(result.procurement.outstanding_approved_value))}.</p>}
          {!!result.suppliers.length && <ul className="space-y-1 text-sm">{result.suppliers.map((supplier, i) => <li key={supplier.supplier_id}>
            Pemasok {i + 1} ({suppliers.get(supplier.supplier_id) ?? supplier.supplier_id.slice(0, 8)}): penerimaan pertama rata-rata {supplier.observed_lead_time.first.average_days ?? "belum tersedia"} hari ({supplier.observed_lead_time.first.count} sampel). Penerimaan lengkap {supplier.observed_lead_time.complete.average_days ?? "belum tersedia"} hari ({supplier.observed_lead_time.complete.count} sampel).
          </li>)}</ul>}
          {result.movement_total !== null && <details><summary>{result.movements.length} dari {result.movement_total} pergerakan dalam cakupan</summary>
            <ul className="pl-4 text-sm">{result.movements.map((item, index) => <li key={index}>
              {names.get(item.product_id) ?? "Produk"} · {({in:"Masuk",out:"Keluar",adjustment:"Penyesuaian"})[item.type]} {item.qty} · {new Date(item.created_at).toLocaleDateString("id-ID",{timeZone:"Asia/Jakarta"})}
            </li>)}</ul></details>}
          {!!result.findings.length && <form onSubmit={submitQuantities} className="space-y-2">
            <h3 className="font-semibold">Kondisi produk</h3>
            <ul className="divide-y divide-line text-sm">{result.findings.map(item => <li key={item.product_id} className="flex flex-wrap items-start justify-between gap-2 py-2">
              <div><strong>{item.name}</strong> · {item.sku}<p>Stok {item.stock} {item.unit}, minimum {item.minimum}. Kedaluwarsa {item.expired_units}, dekat kedaluwarsa {item.near_expiry_units}.</p>
                <p>Penjualan tercatat {item.recorded_units} · {item.observed_start ?? "Awal pengamatan belum tersedia"} s.d. {item.period_end}.</p>
                <p>Prediksi {item.forecast_daily == null ? "belum tersedia" : item.forecast_daily + " per hari"}. Sisa PO {item.ordered_remaining}, belum dipesan {item.approved_unordered}, dalam draft {item.draft_quantity}.</p>
                <p>Lead time konfigurasi {item.configured_lead_days ?? "belum tersedia"} hari.{item.batch_mismatch ? " Jumlah batch perlu diperiksa." : ""}</p>
              </div>
              <label className="text-xs">Jumlah untuk preview<input className="block w-24 rounded border border-line bg-paper px-2 py-1" type="number" min={1} max={100000} step={1} aria-label={"Jumlah " + item.name} value={quantities[item.product_id] ?? ""} onChange={e => setQuantities(old => ({ ...old, [item.product_id]: e.target.value }))} /></label>
            </li>)}</ul>
            <button disabled={!!busy || !Object.values(quantities).some(Boolean)} className="rounded border border-line px-3 py-2 text-sm disabled:opacity-50">Buat preview dari kuantitas pilihan</button>
          </form>}
          {!!result.held.length && <div><h3 className="font-semibold">Perlu ditinjau</h3><ul className="list-disc pl-5 text-sm">
            {result.held.map((item, i) => <li key={i}>{item.product_id && names.get(item.product_id) ? names.get(item.product_id) + ": " : ""}{item.reason}</li>)}
          </ul></div>}
          {!!groups.size && <div className="space-y-3">
            <h3 className="font-semibold">Preview draft</h3>
            <p className="text-sm">Estimasi {rupiah(Number(result.estimate))}{result.budget !== null ? " · batas " + rupiah(Number(result.budget)) : ""}</p>
            {!draftEnabled && <p className="text-sm text-ink/60">Penyimpanan draft dari agen menunggu verifikasi database. Preview tetap bisa ditinjau.</p>}
            {[...groups].map(([supplier, items]) => {
              const draft = run.drafts.find(row => row.supplier_id === supplier);
              return <section key={supplier} className="space-y-2 rounded-lg border border-line p-3">
                <h4 className="font-semibold">{suppliers.get(supplier) ?? "Pemasok"} · {supplier.slice(0, 8)}</h4>
                <ul className="text-sm">{items.map(item => <li key={item.product_id}>{item.name}: {item.quantity} × {rupiah(Number(item.unit_cost))} · {BASIS[item.basis]}</li>)}</ul>
                {draft ? <Link className="font-semibold text-teal" to="/pengadaan">{draft.code} · Lihat pengadaan</Link>
                  : draftEnabled && result.preview_available && (review === supplier
                    ? <div className="flex flex-wrap gap-3"><button type="button" disabled={!!busy} onClick={() => void confirmDraft(supplier)} className="font-semibold text-teal">Konfirmasi simpan draft pemasok ini</button>
                      <button type="button" onClick={() => setReview(null)} className="text-sm">Batal</button></div>
                    : <button type="button" disabled={!!busy} className="font-semibold text-teal" onClick={() => setReview(supplier)}>Tinjau penyimpanan draft</button>)}
              </section>;
            })}
          </div>}
        </> : <>
          {!!run.plan.length && <ol className="list-decimal pl-5 text-sm">{run.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>}
          {run.status === "waiting_approval" && <Link to="/pengadaan" className="font-semibold text-teal">Lihat pengadaan</Link>}
        </>}
      </Card>}
      <Card className="min-w-0"><CardTitle title="Tugas saya" right={<button type="button" disabled={!!busy} onClick={() => setRevision(n => n + 1)} className="text-sm text-teal">Muat ulang</button>} />
        <ul className="space-y-1">{runs.map(item => <li key={item.id}>
          <button disabled={!!busy} onClick={() => void selectRun(item.id)} aria-pressed={item.id === run?.id} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-paper">
            <span className="line-clamp-2">{item.instruction}</span>
            <span className="text-xs text-ink/60">{new Date(item.created_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "short", timeStyle: "short" })}</span>
          </button>
        </li>)}</ul>
      </Card>
    </div>
  </div>;
}
