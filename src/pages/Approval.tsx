import ReferenceQR from "../components/ReferenceQR";
import { useCallback, useEffect, useState } from "react";
import { Badge, Card, Skeleton, ButtonSpinner, ReloadButton, confirmDialog } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { money } from "../lib/procurement";

interface PurchaseOrder {
  id: string; total: string; revision: number; code: string; status: "draft" | "approved" | "rejected"; reason: string | null; notes: string | null; created_by_ai: boolean; created_at: string;
  receiving_cancelled_at?:string|null; fulfillment: string; needs_review: boolean; review_note: string | null; decision_note: string | null;
  suppliers: { name: string } | null;
  purchase_order_items: { id: string; qty: number; cost_text: string; subtotal: string; products: { name: string; unit: string } | null }[];
}
const TABS = [["draft", "Menunggu"], ["approved", "Disetujui"], ["rejected", "Ditolak"]] as const;

export default function Approval() {
  const { user } = useAuth();
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [tab, setTab] = useState<PurchaseOrder["status"]>("draft");
  const [page,setPage] = useState(0);
  const [loadError,setLoadError] = useState("");
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const isOwner = user?.role === "Owner";

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setLoadError("");
    try { const rows = await accountRequest<PurchaseOrder[]>("/purchase-orders?status="+tab+"&limit=20&offset="+page*20,{signal}); if(!signal?.aborted) setOrders(rows); }
    catch (e) { if(!signal?.aborted) setLoadError(e instanceof Error ? e.message : "Daftar PO gagal dimuat."); }
    finally { if(!signal?.aborted) setLoading(false); }
  }, [page,tab]);
  useEffect(() => { const c=new AbortController(); void load(c.signal); return ()=>c.abort(); }, [load]);

  async function act(order: PurchaseOrder, action: "approve" | "reject" | "refresh", total: string) {
    const note = (notes[order.id] ?? "").trim();
    if (action === "reject" && !note) return setMessage(`${order.code}: tulis alasan penolakan dulu.`);
    if (!(await confirmDialog("Konfirmasi tindakan untuk "+order.code+"?"))) return;
    setBusy(order.id);
    setMessage("");
    try {
      if (action === "refresh") {
        await accountRequest(`/purchase-orders/${order.id}/refresh`, { method: "POST" });
        setMessage(`${order.code} diperbarui. Periksa lagi sebelum menyetujui.`);
      } else {
        const { outcome } = await accountRequest<{ outcome: string }>(`/purchase-orders/${order.id}/decision`,
          { method: "POST", body: JSON.stringify({ decision: action, note, expected_total: total, revision: order.revision }) });
        setMessage(outcome === "needs_review" ? `${order.code} belum disetujui karena datanya berubah.`
          : `${order.code} ${outcome === "approved" ? "disetujui" : "ditolak"}.`);
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Keputusan gagal disimpan."); }
    finally { await load(); setBusy(""); }
  }

  const list = orders.filter(o => o.status === tab);
  return <div className="space-y-5">
    <div><h1 className="text-2xl font-extrabold sm:text-3xl">Persetujuan PO</h1><p className="text-ink/60">{isOwner ? "Periksa isi draft, lalu setujui atau tolak." : "Hanya Owner yang dapat menyetujui atau menolak."}</p></div>
    <div className="flex flex-wrap gap-2">{TABS.map(([key, label]) => <button key={key} aria-pressed={tab === key} onClick={() => { setPage(0); setTab(key); }}
      className={`rounded-full px-4 py-2 text-sm font-semibold ${tab === key ? "bg-ink text-white" : "border border-line bg-surface"}`}>{label} ({orders.filter(o => o.status === key).length})</button>)}</div>
    {message && <p role="status" className="rounded-lg bg-signal/20 p-3 text-sm">{message}</p>}
    {loadError ? <Card><div className="flex items-center justify-between gap-3"><p role="alert">{loadError}</p><ReloadButton onClick={()=>void load()} disabled={loading} label="Muat ulang persetujuan" /></div></Card> : loading ? <Skeleton variant="list" /> : !list.length ? <Card><p>Tidak ada PO di bagian ini.</p></Card> : <div className="grid items-start gap-4 lg:grid-cols-2 2xl:grid-cols-3">{list.map(order => {
      const total = order.total;
      return <Card key={order.id}>
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div><h2 className="font-bold">{order.suppliers?.name ?? "Tanpa supplier"}</h2>
            <p className="text-sm text-ink/55">{order.code} · {new Date(order.created_at).toLocaleDateString("id-ID", { day: "numeric", month: "long" })}{order.created_by_ai ? " · disusun AI" : ""}</p></div>
          {order.needs_review && order.status === "draft" ? <Badge tone="bad">Perlu ditinjau ulang</Badge>
            : <Badge tone={order.status === "draft" ? "warn" : order.status === "approved" ? "ok" : "mute"}>{TABS.find(t => t[0] === order.status)![1]}</Badge>}
        </div>
        <ul className="mt-3 divide-y divide-line border-y border-line text-sm">{order.purchase_order_items.map(item => <li key={item.id} className="flex justify-between gap-3 py-2">
          <span className="min-w-0">{item.products?.name}<span className="block text-ink/55">{item.qty} {item.products?.unit} × {money(item.cost_text)}</span></span>
          <span className="shrink-0 tabular-nums">{money(item.subtotal)}</span></li>)}</ul>
        <p className="mt-2 flex justify-between font-bold"><span>Total</span><span>{money(total)}</span></p>
        {order.status==="approved"&&!order.receiving_cancelled_at&&order.fulfillment!=="received"&&<details className="mt-3"><summary className="cursor-pointer text-teal">QR penerimaan</summary><ReferenceQR reference={"STOCKPILOT:PO:v1:"+order.id} label={"QR penerimaan "+order.code}/></details>}
        {order.reason && <details className="mt-3 text-sm"><summary className="cursor-pointer font-semibold text-teal">Alasan pemesanan</summary>
          <ul className="mt-2 space-y-1">{order.reason.split("; ").map((line, i) => <li key={i}>{line}</li>)}</ul></details>}
        {order.notes && <p className="mt-3 text-sm">Catatan pengadaan: {order.notes}</p>}
        <p className="mt-2 text-xs text-ink/55">Revisi draft: {order.revision}</p>
        {order.needs_review && order.status === "draft" && <p className="mt-3 text-sm text-alert">Data berubah: {order.review_note}</p>}
        {order.decision_note && <p className="mt-3 text-sm text-ink/70">Catatan Owner: {order.decision_note}</p>}
        {isOwner && order.status === "draft" && <div className="mt-4 space-y-2">
          <input value={notes[order.id] ?? ""} maxLength={500} onChange={e => setNotes({ ...notes, [order.id]: e.target.value })}
            aria-label={`Catatan untuk ${order.code}`} placeholder="Catatan (wajib kalau ditolak)" className="w-full rounded-lg border border-line bg-paper px-3 py-2.5 text-base" />
          <div className="flex gap-2">
            {order.needs_review
              ? <button disabled={!!busy} onClick={() => act(order, "refresh", total)} className="flex-1 rounded-lg bg-ink py-2.5 font-semibold text-white disabled:opacity-40">Pakai data terbaru</button>
              : <button disabled={!!busy} onClick={() => act(order, "approve", total)} className="flex-1 rounded-lg bg-teal py-2.5 font-semibold text-white disabled:opacity-40">{busy === order.id ? <ButtonSpinner /> : "Setujui"}</button>}
            <button disabled={!!busy} onClick={() => act(order, "reject", total)} className="rounded-lg border border-alert px-5 py-2.5 font-semibold text-alert disabled:opacity-40">Tolak</button>
          </div>
        </div>}
      </Card>;
    })}</div>}
    <div className="flex gap-4"><button disabled={!page || loading} onClick={()=>setPage(page-1)}>Sebelumnya</button><button disabled={orders.length<20 || loading} onClick={()=>setPage(page+1)}>Berikutnya</button></div>
  </div>;
}
