import { FormEvent, useState } from "react";
import { Link } from "react-router-dom";
import { ButtonSpinner } from "./ui";

const formatMoney = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 0, maximumFractionDigits: 2 });
const rupiah = (value: number) => formatMoney.format(value);

interface Finding {
  product_id: string; name: string; sku: string; unit: string; stock: number; minimum: number;
  status: string; expired_units: number; near_expiry_units: number; batch_mismatch: boolean;
  recorded_units: number; observed_start: string | null; period_end: string;
  forecast_daily: string | null; supplier_id: string | null; supplier_name: string | null;
}
interface Candidate {
  product_id: string; name: string; supplier_id: string; quantity: number;
  unit_cost: string; estimate: string; basis: "minimum_stock_gap" | "user_quantity" | "eligible_forecast";
}
interface ReceivedLead {
  supplier_id: string; observed_lead_time: {
    first: { count: number; average_days: string | null };
    complete: { count: number; average_days: string | null };
  };
}
export interface Result {
  context: { days: number }; intent: string;
  plan: { id: number; objective: string; status: string; summary: string }[];
  findings: Finding[]; suggestions: Candidate[]; held: { product_id: string | null; reason: string }[];
  warnings: string[]; budget: string | null; estimate: string | null; preview_available: boolean;
  inventory_valuation: string | null; suppliers: ReceivedLead[]; supplier_names: Record<string, string>;
  movements: { product_id: string; type: "in" | "out" | "adjustment"; qty: number; created_at: string }[];
  movement_total: number | null;
  procurement: { created_from: string; created_through: string; orders: number; statuses: Record<string, number>; outstanding_approved_value: string } | null;
  revenue: { total: string; recorded_transactions: number; start: string; end: string } | null;
}
export interface Draft { id: string; code: string; supplier_id: string; status: string }
export interface Run {
  id: string; conversation_id?: string | null; instruction: string; mode: "llm" | "simulasi"; created_at: string;
  title?: string | null; answer: string | null; status: "running" | "waiting_approval" | "completed" | "failed";
  plan: string[]; result: Result | null; drafts: Draft[];
}
export type Items = { product_id: string; quantity: number }[];

const BASIS = {
  minimum_stock_gap: "Selisih stok minimum",
  user_quantity: "Jumlah dari Anda",
  eligible_forecast: "Berdasarkan prediksi",
};
const STATUS_CHIP: Record<string, { label: string; tone: string }> = {
  habis: { label: "Habis", tone: "bg-alert/12 text-alert" },
  rendah: { label: "Menipis", tone: "bg-signal/30 text-ink" },
  aman: { label: "Aman", tone: "bg-teal/12 text-teal" },
};

function Fold({ title, children, open }: { title: string; children: React.ReactNode; open?: boolean }) {
  return <details open={open} className="group overflow-hidden rounded-2xl border border-line bg-surface">
    <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm font-semibold hover:bg-teal/5">
      {title}<span aria-hidden="true" className="text-teal transition-transform group-open:rotate-180">▾</span>
    </summary>
    <div className="border-t border-line px-4 py-3">{children}</div>
  </details>;
}

export default function AssistantAnswer({ run, busy, draftEnabled, onPreview, onConfirm, onInvalid }: {
  run: Run; busy: boolean; draftEnabled: boolean;
  onPreview: (run: Run, items: Items) => void; onConfirm: (run: Run, supplier: string) => Promise<void>; onInvalid: (message: string) => void;
}) {
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [review, setReview] = useState("");
  const result = run.result;
  if (!result || result.intent === "chat") {
    return result?.warnings.length ? <p className="text-xs text-ink/55">{result.warnings.join(" ")}</p> : null;
  }

  const groups = new Map<string, Candidate[]>();
  result.suggestions.forEach(item => groups.set(item.supplier_id, [...(groups.get(item.supplier_id) ?? []), item]));
  const names = new Map(result.findings.map(item => [item.product_id, item.name]));
  const suppliers = new Map<string, string>(Object.entries(result.supplier_names ?? {}));
  result.findings.forEach(item => { if (item.supplier_id && item.supplier_name) suppliers.set(item.supplier_id, item.supplier_name); });

  function submitQuantities(event: FormEvent) {
    event.preventDefault();
    const items = Object.entries(quantities).filter(([, value]) => value.trim())
      .map(([product_id, value]) => ({ product_id, quantity: Number(value) }));
    if (!items.length || items.length > 20 || items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100000)) {
      onInvalid("Pilih 1–20 produk dan masukkan jumlah bulat 1–100.000.");
      return;
    }
    onPreview(run, items);
  }

  return <div className="space-y-2">
    {!!groups.size && <div className="space-y-3 rounded-2xl border border-teal/30 bg-teal/5 p-3 sm:p-4">
      <div><h3 className="font-bold">Preview draft pengadaan</h3><p className="text-sm">Estimasi <strong>{rupiah(Number(result.estimate))}</strong>{result.budget !== null ? " · batas " + rupiah(Number(result.budget)) : ""}</p></div>
      {!draftEnabled && <p className="text-xs text-ink/60">Penyimpanan draft belum diaktifkan. Preview tetap bisa dilihat.</p>}
      {[...groups].map(([supplier, items]) => {
        const draft = run.drafts.find(row => row.supplier_id === supplier);
        return <section key={supplier} className="rounded-xl border border-line bg-surface p-3">
          <h4 className="text-sm font-bold">{suppliers.get(supplier) ?? "Pemasok"}</h4>
          <ul className="divide-y divide-line text-sm">{items.map(item => <li key={item.product_id} className="flex justify-between gap-3 py-2"><span className="min-w-0">{item.name}<span className="block text-xs text-ink/55">{item.quantity} × {rupiah(Number(item.unit_cost))} · {BASIS[item.basis]}</span></span><strong className="shrink-0">{rupiah(Number(item.estimate))}</strong></li>)}</ul>
          {draft ? <Link className="mt-2 inline-flex rounded-lg bg-teal px-3 py-2 text-sm font-semibold text-white" to="/pengadaan">{draft.code} · Lihat pengadaan</Link>
            : draftEnabled && result.preview_available && (review === supplier
              ? <div className="mt-2 flex flex-wrap items-center gap-3"><button type="button" disabled={busy} onClick={() => void onConfirm(run, supplier).then(() => setReview(""))} className="min-h-10 rounded-lg bg-teal px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? <ButtonSpinner /> : "Konfirmasi simpan draft"}</button><button type="button" onClick={() => setReview("")} className="min-h-10 px-2 text-sm text-ink/60">Batal</button></div>
              : <button type="button" disabled={busy} onClick={() => setReview(supplier)} className="mt-2 min-h-10 rounded-lg border border-teal px-3 py-2 text-sm font-semibold text-teal disabled:opacity-50">Tinjau penyimpanan draft</button>)}
        </section>;
      })}
      <p className="text-xs text-ink/55">Draft tersimpan hanya setelah Anda konfirmasi. Persetujuan final di halaman Persetujuan PO.</p>
    </div>}

    {!!result.findings.length && <Fold title={`Detail ${result.findings.length} produk`}>
      <form onSubmit={submitQuantities}>
        <p className="text-xs text-ink/55">Isi jumlah pada produk yang mau dibelanjakan, lalu buat preview.</p>
        <ul className="max-h-96 divide-y divide-line overflow-y-auto overscroll-contain">{result.findings.map(item => {
          const chip = STATUS_CHIP[item.status] ?? STATUS_CHIP.aman;
          return <li key={item.product_id} className="flex items-center justify-between gap-3 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{item.name} <span className={`ml-1 inline-block rounded-full px-2 py-0.5 text-[11px] ${chip.tone}`}>{chip.label}</span></p>
              <p className="text-xs text-ink/65">Stok {item.stock} {item.unit} · min {item.minimum} · terjual {item.recorded_units}</p>
              {!!(item.expired_units || item.near_expiry_units) && <p className="text-xs text-alert">Kedaluwarsa {item.expired_units} · hampir {item.near_expiry_units}</p>}
              {item.batch_mismatch && <p className="text-xs font-semibold text-alert">Jumlah batch perlu diperiksa.</p>}
              <p className="text-[11px] text-ink/45">{item.sku} · {item.observed_start ?? "awal belum tercatat"} s.d. {item.period_end}{item.forecast_daily != null && ` · prediksi ${item.forecast_daily}/hari`}</p>
            </div>
            <input className="w-20 shrink-0 rounded-lg border border-line bg-paper px-2 py-2 text-center text-sm" type="number" inputMode="numeric" min={1} max={100000} step={1} placeholder="Qty" aria-label={"Jumlah " + item.name} value={quantities[item.product_id] ?? ""} onChange={e => setQuantities(old => ({ ...old, [item.product_id]: e.target.value }))} />
          </li>;
        })}</ul>
        <button disabled={busy || !Object.values(quantities).some(Boolean)} className="mt-2 min-h-10 w-full rounded-xl bg-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-40 sm:w-auto">Buat preview pilihan</button>
      </form>
    </Fold>}

    {(!!result.held.length || !!result.warnings.length) && <Fold title="Catatan data">
      <ul className="list-disc space-y-1 pl-4 text-sm text-ink/70">
        {result.held.map((item, i) => <li key={"h" + i}>{item.product_id && names.get(item.product_id) ? names.get(item.product_id) + ": " : ""}{item.reason}</li>)}
        {result.warnings.map(warning => <li key={warning}>{warning}</li>)}
      </ul>
    </Fold>}

    {(result.revenue || result.procurement || result.inventory_valuation !== null || result.movement_total !== null) && <Fold title="Ringkasan angka">
      <div className="space-y-2 text-sm">
        {result.inventory_valuation !== null && <p>Nilai stok {result.findings.length} produk: <strong>{rupiah(Number(result.inventory_valuation))}</strong></p>}
        {result.revenue && <p>Pendapatan {result.revenue.start} s.d. {result.revenue.end}: <strong>{rupiah(Number(result.revenue.total))}</strong> dari {result.revenue.recorded_transactions} transaksi.</p>}
        {result.procurement && <p>{result.procurement.orders} PO ({result.procurement.created_from} s.d. {result.procurement.created_through}). Diterima sebagian {result.procurement.statuses.approved_partially_received ?? 0}, lengkap {result.procurement.statuses.approved_received ?? 0}. Sisa disetujui {rupiah(Number(result.procurement.outstanding_approved_value))}.</p>}
        {result.suppliers.map(supplier => <p key={supplier.supplier_id}>Lead time {suppliers.get(supplier.supplier_id) ?? supplier.supplier_id.slice(0, 8)}: pertama {supplier.observed_lead_time.first.average_days ?? "belum ada"} hari, lengkap {supplier.observed_lead_time.complete.average_days ?? "belum ada"} hari.</p>)}
        {result.movement_total !== null && <ul className="space-y-1">{result.movements.map((item, index) => <li key={index}>{names.get(item.product_id) ?? "Produk"} · {({ in: "Masuk", out: "Keluar", adjustment: "Penyesuaian" })[item.type]} {item.qty} · {new Date(item.created_at).toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta" })}</li>)}</ul>}
      </div>
    </Fold>}
  </div>;
}
