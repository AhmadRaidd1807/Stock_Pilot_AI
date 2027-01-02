import SearchCombobox from "../components/SearchCombobox";
import { Select } from "../components/SearchCombobox";
import ReferenceQR from "../components/ReferenceQR";
import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Card, Modal, ReloadButton, Skeleton, confirmDialog } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { Batch, button, cents, decimal, fulfillmentLabel, input, Item, money, Order, Product, Supplier } from "../lib/procurement";

const base = "/purchase-orders";
const message = (e: unknown) => e instanceof Error ? e.message : "Permintaan gagal.";
const write = (path: string, method: string, body?: unknown) => accountRequest(path, {method, body: JSON.stringify(body)});
const dateTime = (value: string) => new Date(value).toLocaleString("id-ID", {timeZone:"Asia/Jakarta"});
const blank = () => ({product_id:"", qty:1, unit_cost:"0.00"});

function useOptions<T>(path: string) {
  const [rows,setRows] = useState<T[]>([]);
  const [error,setError] = useState("");
  const [loading,setLoading] = useState(true);
  useEffect(() => {
    const controller = new AbortController();
    setRows([]); setError(""); setLoading(true);
    accountRequest<T[]>(path+(path.includes("?")?"&":"?")+"limit=25", {signal:controller.signal}).then(data => {if (!controller.signal.aborted) setRows(data);})
      .catch(e => {if (!controller.signal.aborted) setError(message(e));})
      .finally(() => {if (!controller.signal.aborted) setLoading(false);});
    return () => controller.abort();
  }, [path]);
  return {rows,error,loading};
}

function DraftForm({order, close, saved}: {order?:Order; close:()=>void; saved:()=>void}) {
  const [supplier,setSupplier] = useState(order?.supplier_id || "");
  const [reason,setReason] = useState(order?.reason || "");
  const [notes,setNotes] = useState(order?.notes || "");
  const [lines,setLines] = useState(order?.purchase_order_items.map(i => ({product_id:i.product_id,qty:i.qty,unit_cost:i.cost_text})) || [blank()]);

  const [busy,setBusy] = useState(false);
  const [err,setErr] = useState("");
  const change = (i:number, patch:Partial<ReturnType<typeof blank>>) => setLines(lines.map((line,n) => n === i ? {...line,...patch} : line));
  async function submit(e:FormEvent) {
    e.preventDefault();
    if (!(await confirmDialog("Simpan draft PO ini?"))) return;
    setBusy(true); setErr("");
    try {
      await write(base+(order ? "/"+order.id : ""), order ? "PATCH" : "POST", {supplier_id:supplier,reason,notes,items:lines,revision:order?.revision});
      saved();
    } catch(e) {setErr(message(e));} finally {setBusy(false);}
  }
  return <Modal wide title={order ? "Edit "+order.code : "Draft PO manual"} onClose={() => {if (!busy) close();}}>
    <form className="space-y-3" onSubmit={submit}>
      <SearchCombobox source="suppliers" label="Supplier PO" required value={supplier} disabled={busy} onChange={id=>{setSupplier(id);setLines([blank()])}}/>
      {lines.map((line,i)=><fieldset key={i} className="flex flex-wrap items-end gap-2 rounded-lg border border-line p-2">
        <legend>Item {i+1}</legend>
        <SearchCombobox source="products" label={'Produk item '+(i+1)} required value={line.product_id} disabled={busy||!supplier} params={{supplier_id:supplier,active:'true'}} disabledIds={lines.filter((_,n)=>n!==i).map(item=>item.product_id)} onChange={(id,row)=>change(i,{product_id:id,unit_cost:String(row?.buy_price??0)})}/>

        <label>Jumlah <input required type="number" min="1" max="100000" className={input+" w-24"} value={line.qty || ""} onChange={e=>change(i,{qty:Number(e.target.value)})}/></label>
        <label>Harga satuan <input required type="number" min="0" max="999999999999.99" step="0.01" className={input+" w-36"} value={line.unit_cost} onChange={e=>change(i,{unit_cost:e.target.value})}/></label>
        <span>{money(decimal(cents(line.unit_cost)*BigInt(Math.trunc(line.qty)||0)))}</span>
        <button type="button" className={button} disabled={lines.length===1} onClick={()=>setLines(lines.filter((_,n)=>n!==i))}>Hapus item</button>
      </fieldset>)}
      <button type="button" className={button} disabled={lines.length>=100} onClick={()=>setLines([...lines,blank()])}>Tambah item</button>
      <strong className="block">Total {money(decimal(lines.reduce((sum,l)=>sum+cents(l.unit_cost)*BigInt(Math.trunc(l.qty)||0),0n)))}</strong>
      <label className="block">Alasan pengadaan <input className={input+" w-full"} required maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/></label>
      <label className="block">Catatan <textarea className={input+" w-full"} maxLength={500} value={notes} onChange={e=>setNotes(e.target.value)}/></label>
      {err && <p role="alert">{err}</p>}<button className={button} disabled={busy || !supplier}>Simpan draft</button>
    </form>
  </Modal>;
}

function Receiving({order,item,saved}: {order:Order;item:Item;saved:()=>void}) {
  const {user} = useAuth();
  const key = ["receipt",user?.id,order.id,item.id].join(".");
  const batches = useOptions<Batch>("/batches?product_id="+item.product_id);
  const [acknowledged,setAcknowledged] = useState(false);
  const [lastAttempt] = useState(() => {
    try {
      const attempt = JSON.parse(sessionStorage.getItem(key) || "null");
      return attempt;
    } catch { return null; }
  });
  const confirmed = lastAttempt && item.po_receipts.some(r => r.id === lastAttempt.id);
  const pending = confirmed ? null : lastAttempt?.payload;
  const [qty,setQty] = useState<number>(pending?.qty ?? 1);
  const [batch,setBatch] = useState<string>(pending?.batch_id || "");
  const [note,setNote] = useState<string>(pending?.note || "");
  const [busy,setBusy] = useState(false), [error,setError] = useState("");
  async function submit(e:FormEvent) {
    e.preventDefault();
    if (!(await confirmDialog("Catat penerimaan dan tambah stok produk ini?"))) return;
    setBusy(true); setError("");
    try {
      const payload = {item_id:item.id,qty,batch_id:batch || null,note};
      const previous = JSON.parse(sessionStorage.getItem(key) || "null");
      if (previous && JSON.stringify(previous.payload)!==JSON.stringify(payload) && !item.po_receipts.some(r=>r.id===previous.id))
        throw new Error("Percobaan sebelumnya belum dikonfirmasi. Muat ulang detail dan ulangi jumlah, batch, dan catatan yang sama.");
      const id = previous && !item.po_receipts.some(r=>r.id===previous.id) ? previous.id : crypto.randomUUID();
      sessionStorage.setItem(key,JSON.stringify({id,payload}));
      try { await write(base+"/"+order.id+"/receipts","POST",{...payload,request_id:id}); }
      catch(e) { if (/^HTTP (403|409|422)/.test(message(e))) sessionStorage.removeItem(key); throw e; }
      sessionStorage.removeItem(key); saved();
    } catch(e) {setError(message(e));} finally {setBusy(false);}
  }
  if (confirmed && !acknowledged) return <p role="status">Penerimaan sebelumnya tercatat. <button className={button} onClick={()=>{sessionStorage.removeItem(key);setAcknowledged(true);}}>Mulai penerimaan berikutnya</button></p>;
  return <form onSubmit={submit} className="mt-2 flex flex-wrap items-end gap-2">
    <label>Jumlah diterima <input required className={input+" w-24"} type="number" min={1} max={item.remaining} value={qty || ""} onChange={e=>setQty(Number(e.target.value))}/></label>
    <SearchCombobox source="batches" label="Batch penerimaan" params={{product_id:item.product_id}} value={batch} required={batches.rows.length>0} disabled={busy} onChange={setBatch}/>

    <label>Catatan <input className={input} value={note} maxLength={500} onChange={e=>setNote(e.target.value)}/></label>
    <button className={button} disabled={busy || batches.loading || !!batches.error}>Terima barang</button>
    {(error || batches.error) && <p role="alert">{error || batches.error}</p>}
  </form>;
}

export default function PurchaseOrders() {
  const {user}=useAuth();
  const [cancelReason,setCancelReason]=useState('');

  const [filters,setFilters] = useState({q:"",supplier_id:"",status:"",start:"",end:""});
  const [offset,setOffset] = useState(0), [reload,setReload] = useState(0);
  const [orders,setOrders] = useState<Order[]>([]), [selected,setSelected] = useState("");
  const [detail,setDetail] = useState<Order|null>(null), [edit,setEdit] = useState<Order | "new" | null>(null);
  const [loading,setLoading] = useState(true), [error,setError] = useState(""), [busy,setBusy] = useState(false);
  const refresh = () => setReload(n=>n+1);
  useEffect(()=>{
    const c = new AbortController();
    setLoading(true); setError(""); setDetail(null);
    const params = new URLSearchParams({limit:"20",offset:String(offset)});
    Object.entries(filters).forEach(([k,v])=>{if(v) params.set(k,v);});
    Promise.all([accountRequest<Order[]>(base+"?"+params,{signal:c.signal}),selected ? accountRequest<Order>(base+"/"+selected,{signal:c.signal}) : Promise.resolve(null)])
      .then(([rows,one])=>{if(!c.signal.aborted){setOrders(rows);setDetail(one);}})
      .catch(e=>{if(!c.signal.aborted)setError(message(e));}).finally(()=>{if(!c.signal.aborted)setLoading(false);});
    return ()=>c.abort();
  },[offset,filters,reload,selected]);
  function filter(k:keyof typeof filters,v:string){setOffset(0);setSelected("");setFilters({...filters,[k]:v});}
  async function mark(order:Order) {
    if(!(await confirmDialog("Pesanan sudah disampaikan ke supplier?"))) return;
    setBusy(true);
    try{await write(base+"/"+order.id+"/order","POST");refresh();}catch(e){setError(message(e));}finally{setBusy(false);}
  }
  return <div className="space-y-4"><header className="flex flex-wrap justify-between gap-2"><h1 className="text-2xl font-bold">Purchase Order</h1>
    <button className={button} onClick={()=>setEdit("new")}>Buat draft manual</button></header>
    <Card className="flex flex-wrap gap-2"><input className={input} aria-label="Cari PO" placeholder="Kode PO atau alasan" value={filters.q} onChange={e=>filter("q",e.target.value)}/>
      <SearchCombobox source="suppliers" label="Filter supplier" hideLabel value={filters.supplier_id} onChange={id=>filter('supplier_id',id)}/>

      <Select aria-label="Filter status" className={input} value={filters.status} onChange={e=>filter("status",e.target.value)}><option value="">Semua status</option>{["draft","approved","rejected"].map(s=><option key={s}>{s}</option>)}</Select>
      <label>Dari <input type="date" className={input} value={filters.start} onChange={e=>filter("start",e.target.value)}/></label><label>Sampai <input type="date" className={input} value={filters.end} onChange={e=>filter("end",e.target.value)}/></label></Card>

    {error ? <Card><div className="flex items-center justify-between gap-3"><p role="alert">{error}</p><ReloadButton onClick={refresh} label="Muat ulang pengadaan" /></div></Card> : loading ? <Skeleton variant="list"/> : <>
      <Card>{orders.length ? orders.map(o=><button key={o.id} onClick={()=>setSelected(o.id)} className="flex w-full flex-wrap justify-between gap-2 border-b border-line py-3 text-left"><b>{o.code}</b><span>{o.suppliers?.name} · {o.created_by_ai?"AI":"Manual"}</span><span>{o.status} · {money(o.total)}</span></button>) : <p>Belum ada PO untuk filter ini.</p>}</Card>
      <div className="flex gap-2"><button className={button} disabled={!offset} onClick={()=>setOffset(offset-20)}>Sebelumnya</button><button className={button} disabled={orders.length<20} onClick={()=>setOffset(offset+20)}>Berikutnya</button></div>
    </>}
    {detail && !edit && <Modal wide title={detail.code} onClose={()=>setSelected("")}><div className="space-y-3">
      <p>{detail.suppliers?.name} · {detail.created_by_ai?"AI":"Manual"} · {detail.status}</p>
      <p>Dibuat {dateTime(detail.created_at)}{detail.decided_at && " · Keputusan "+dateTime(detail.decided_at)}{detail.ordered_at && " · Dipesan "+dateTime(detail.ordered_at)}</p>
      {detail.status==="approved" && <p>{fulfillmentLabel[detail.fulfillment]}</p>}
      {detail.status==="approved"&&!detail.receiving_cancelled_at&&detail.fulfillment!=="received"&&<ReferenceQR reference={"STOCKPILOT:PO:v1:"+detail.id} label={"QR penerimaan "+detail.code}/>}
      {detail.receiving_cancelled_at&&<p role="status" className="text-alert">Sisa penerimaan dibatalkan: {detail.receiving_cancelled_reason}</p>}
      {!detail.receiving_cancelled_at&&user?.role==="Owner"&&["ordered","partially_received"].includes(detail.fulfillment)&&<div className="rounded border border-line p-3"><label>Alasan pembatalan sisa penerimaan<input maxLength={500} value={cancelReason} onChange={e=>setCancelReason(e.target.value)} className={input}/></label><button disabled={busy||!cancelReason.trim()} className={button} onClick={async()=>{if(!await confirmDialog('Batalkan sisa penerimaan? Stok yang sudah diterima tidak dikurangi.'))return;setBusy(true);try{await write(base+'/'+detail.id+'/cancel-receiving','POST',{reason:cancelReason});setCancelReason('');refresh()}catch(e){setError(message(e))}finally{setBusy(false)}}}>Batalkan sisa penerimaan</button></div>}
      <p>{detail.reason}</p>{detail.notes && <p>Catatan: {detail.notes}</p>}
      {detail.purchase_order_items.map(i=><section key={i.id} className="border-t border-line py-2"><b>{i.products.name}</b><p>{i.qty} × {money(i.cost_text)} = {money(i.subtotal)}</p><p>Diterima {i.received} · Sisa {i.remaining}</p>
        {i.po_receipts.map(r=><p key={r.id} className="text-sm">{dateTime(r.created_at)} · {r.profiles?.full_name || r.actor_id} · {r.qty} {i.products.unit} · {r.product_batches?.batch_code || "Tanpa batch"} {r.product_batches?.expiry_date} {r.note}</p>)}
        {i.remaining>0 && !detail.receiving_cancelled_at && ["ordered","partially_received"].includes(detail.fulfillment) && <Receiving order={detail} item={i} saved={refresh}/>}</section>)}
      <strong>Total {money(detail.total)}</strong>
      <div className="flex flex-wrap gap-2">{detail.status==="draft" && <><Link className={button} to="/persetujuan">Panel persetujuan</Link>{!detail.created_by_ai && <button className={button} onClick={()=>setEdit(detail)}>Edit draft</button>}</>}
        {detail.status==="approved" && detail.fulfillment==="pending_order" && <button disabled={busy} className={button} onClick={()=>mark(detail)}>Tandai dipesan</button>}</div>
    </div></Modal>}
    {edit && <DraftForm order={edit==="new"?undefined:edit} close={()=>setEdit(null)} saved={()=>{setEdit(null);refresh();}}/>}
  </div>;
}
