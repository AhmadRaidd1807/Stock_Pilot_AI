import { FormEvent, useEffect, useState } from "react";
import Scanner from "./Scanner";
import { ButtonSpinner, Modal } from "./ui";
import { accountRequest } from "../lib/accounts";
import { rupiah } from "../lib/format";
import { newId } from "../lib/id";
import { supabase } from "../lib/supabase";

interface Product { id: string; name: string; sku: string; stock: number; unit: string }
interface Batch { id: string; batch_code: string; expiry_date: string; qty: number }
interface Line { id: string; product: Product; batches: Batch[]; batchId: string; qty: string; price: string }
export interface ReceiptData { id: string; date: string; lines: { name: string; qty: number; price: number }[] }

const field = "rounded-xl border border-line bg-surface px-3 py-2 text-sm outline-none focus:border-teal";
const primary = "inline-flex min-h-10 items-center justify-center rounded-full bg-teal px-5 text-sm font-semibold text-white disabled:opacity-40";
const ghost = "min-h-10 rounded-full border border-line bg-surface px-4 text-sm font-semibold";
const errorText = (error: unknown) => error instanceof Error ? error.message : "Permintaan gagal.";
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });

export function SalesCart({ onClose, onSaved }: { onClose: () => void; onSaved: (data: ReceiptData) => void }) {
  const [receiptId] = useState(() => newId());
  const [lines, setLines] = useState<Line[]>([]);
  const [date, setDate] = useState(today);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Product[]>([]);
  const [scanner, setScanner] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!query.trim()) { setFound([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      accountRequest<Product[]>("/products?limit=8&q=" + encodeURIComponent(query.trim()), { signal: controller.signal })
        .then(rows => { if (!controller.signal.aborted) setFound(rows); })
        .catch(e => { if (!controller.signal.aborted) setError(errorText(e)); });
    }, 300);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query]);

  const change = (id: string, patch: Partial<Line>) => setLines(items => items.map(line => line.id === id ? { ...line, ...patch } : line));

  async function add(product: Product) {
    setQuery(""); setFound([]); setError("");
    const existing = lines.find(line => line.product.id === product.id);
    if (existing) { change(existing.id, { qty: String(Number(existing.qty) + 1) }); return; }
    if (lines.length >= 30) { setError("Satu transaksi maksimal 30 barang."); return; }
    try {
      const batches = await accountRequest<Batch[]>("/batches?limit=100&product_id=" + product.id);
      const price = supabase ? (await supabase.from("product_prices").select("sell_price").eq("product_id", product.id).maybeSingle()).data : null;
      // Batch yang belum kedaluwarsa dan paling dekat tanggalnya dipilih dulu (FEFO).
      const first = batches.find(batch => batch.qty > 0 && batch.expiry_date >= today());
      setLines(items => items.some(line => line.product.id === product.id) ? items : [...items, {
        id: newId(), product, batches, batchId: first?.id ?? "", qty: "1", price: price ? String(price.sell_price) : "",
      }]);
    } catch (e) { setError(errorText(e)); }
  }

  async function scan(code: string) {
    setScanner(false);
    try { await add(await accountRequest<Product>("/product-identifiers/lookup?code=" + encodeURIComponent(code))); }
    catch (e) { setError(errorText(e)); }
  }

  const total = lines.reduce((sum, line) => sum + (Number(line.qty) || 0) * (Number(line.price) || 0), 0);
  const invalid = !lines.length || !date || lines.some(line => !Number.isInteger(Number(line.qty)) || Number(line.qty) < 1
    || line.price === "" || Number(line.price) < 0 || (line.batches.length > 0 && !line.batchId));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (invalid || busy) return;
    setBusy(true); setError("");
    try {
      await accountRequest("/sales/cart", { method: "POST", body: JSON.stringify({
        receipt_id: receiptId, sold_on: date,
        items: lines.map(line => ({ id: line.id, product_id: line.product.id, batch_id: line.batchId || null, qty: Number(line.qty), unit_price: line.price })),
      }) });
      onSaved({ id: receiptId, date, lines: lines.map(line => ({ name: line.product.name, qty: Number(line.qty), price: Number(line.price) })) });
    } catch (e) { setError(errorText(e)); setBusy(false); }
  }

  return <Modal title="Transaksi penjualan" wide onClose={() => { if (!busy) onClose(); }}>
    {scanner && <Scanner onClose={() => setScanner(false)} onScan={code => void scan(code)} />}
    <form onSubmit={save} onKeyDown={e => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }} className="space-y-3">
      <div className="flex gap-2">
        <input className={field + " min-w-0 flex-1"} value={query} onChange={e => setQuery(e.target.value)} placeholder="Cari nama atau SKU produk…" aria-label="Cari produk" />
        <button type="button" className={ghost} onClick={() => setScanner(true)}>Pindai</button>
      </div>
      {!!found.length && <ul className="max-h-48 divide-y divide-line overflow-auto rounded-xl border border-line">
        {found.map(product => <li key={product.id}><button type="button" disabled={product.stock < 1} onClick={() => void add(product)} className="flex w-full justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-teal/10 disabled:opacity-40">
          <span>{product.name} <span className="text-xs text-ink/50">{product.sku}</span></span><span className="shrink-0 text-xs">Stok {product.stock}</span>
        </button></li>)}
      </ul>}
      <ul className="divide-y divide-line">{lines.map(line => <li key={line.id} className="flex flex-wrap items-center gap-2 py-2">
        <span className="min-w-40 flex-1 text-sm font-semibold">{line.product.name}<span className="block text-xs font-normal text-ink/50">Stok {line.product.stock} {line.product.unit}</span></span>
        {!!line.batches.length && <select className={field} aria-label={"Batch " + line.product.name} value={line.batchId} onChange={e => change(line.id, { batchId: e.target.value })}>
          <option value="">Pilih batch</option>{line.batches.filter(batch => batch.qty > 0).map(batch => <option key={batch.id} value={batch.id}>{batch.batch_code} · {batch.expiry_date} · {batch.qty}</option>)}
        </select>}
        <input className={field + " w-20"} type="number" min={1} step={1} aria-label={"Jumlah " + line.product.name} value={line.qty} onChange={e => change(line.id, { qty: e.target.value })} />
        <input className={field + " w-32"} type="number" min={0} step="0.01" placeholder="Harga" aria-label={"Harga " + line.product.name} value={line.price} onChange={e => change(line.id, { price: e.target.value })} />
        <button type="button" onClick={() => setLines(items => items.filter(item => item.id !== line.id))} className="px-2 text-sm text-alert">Hapus</button>
      </li>)}</ul>
      {!lines.length && <p className="py-4 text-center text-sm text-ink/50">Keranjang masih kosong.</p>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <label className="flex items-center gap-2 text-sm">Tanggal<input type="date" className={field} value={date} onChange={e => setDate(e.target.value)} /></label>
        <p className="text-lg font-extrabold">Total {rupiah(total)}</p>
      </div>
      {error && <p role="alert" className="rounded-xl bg-signal/20 px-4 py-2 text-sm">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" className={ghost} disabled={busy} onClick={onClose}>Tutup</button>
        <button className={primary} disabled={invalid || busy}>{busy ? <ButtonSpinner /> : "Simpan transaksi"}</button></div>
    </form>
  </Modal>;
}

export function Receipt({ data, onClose }: { data: ReceiptData; onClose: () => void }) {
  const total = data.lines.reduce((sum, line) => sum + line.qty * line.price, 0);
  function print() {
    const page = window.open("", "_blank", "width=380,height=600");
    if (!page) return;
    const doc = page.document;
    doc.title = "Struk " + data.id.slice(0, 8);
    doc.body.style.cssText = "font:12px monospace;width:72mm;margin:0 auto;padding:8px";
    // textContent dipakai agar nama produk tidak dibaca sebagai HTML.
    const add = (text: string, style = "") => { const row = doc.createElement("div"); row.textContent = text; row.style.cssText = style; doc.body.append(row); };
    add("StockPilot", "text-align:center;font-weight:bold;font-size:14px");
    add(data.date + " · " + data.id.slice(0, 8), "text-align:center;margin-bottom:8px");
    data.lines.forEach(line => { add(line.name); add(`${line.qty} x ${rupiah(line.price)} = ${rupiah(line.qty * line.price)}`, "text-align:right"); });
    add("TOTAL " + rupiah(total), "border-top:1px dashed #000;margin-top:8px;padding-top:4px;text-align:right;font-weight:bold");
    add("Terima kasih", "text-align:center;margin-top:8px");
    page.focus();
    page.print();
  }
  return <Modal title="Struk" onClose={onClose}>
    <p className="text-xs text-ink/50">{data.date} · {data.id.slice(0, 8)}</p>
    <ul className="my-2 divide-y divide-line text-sm">{data.lines.map((line, i) => <li key={i} className="flex justify-between gap-3 py-2"><span>{line.name}<span className="block text-xs text-ink/55">{line.qty} × {rupiah(line.price)}</span></span><strong>{rupiah(line.qty * line.price)}</strong></li>)}</ul>
    <p className="text-right text-lg font-extrabold">Total {rupiah(total)}</p>
    <div className="mt-3 flex justify-end gap-2"><button className={ghost} onClick={onClose}>Tutup</button><button className={primary} onClick={print}>Cetak</button></div>
  </Modal>;
}

export function VoidSale({ id, qty, onClose, onDone }: { id: string; qty: number; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!reason.trim() || busy) return;
    setBusy(true); setError("");
    try { await accountRequest("/sales/" + id + "/void", { method: "POST", body: JSON.stringify({ reason }) }); onDone(); }
    catch (e) { setError(errorText(e)); setBusy(false); }
  }
  return <Modal title="Batalkan penjualan" onClose={() => { if (!busy) onClose(); }}>
    <form onSubmit={submit} className="space-y-3">
      <p className="text-sm">{qty} unit akan dikembalikan ke stok dan dikeluarkan dari omzet. Tindakan ini tidak bisa diurungkan.</p>
      <input autoFocus maxLength={200} className={field + " w-full"} value={reason} onChange={e => setReason(e.target.value)} placeholder="Alasan, misalnya salah input" aria-label="Alasan batal" />
      {error && <p role="alert" className="text-sm text-alert">{error}</p>}
      <div className="flex justify-end gap-2"><button type="button" className={ghost} disabled={busy} onClick={onClose}>Kembali</button>
        <button className={primary} disabled={busy || !reason.trim()}>{busy ? <ButtonSpinner /> : "Batalkan penjualan"}</button></div>
    </form>
  </Modal>;
}