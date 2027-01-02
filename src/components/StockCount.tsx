import { FormEvent, useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { Modal, confirmDialog } from "./ui";

type Product = {id:string;name:string;sku:string;stock:number};
export default function StockCount({onClose}:{onClose:()=>void}) {
  const [search,setSearch]=useState("");
  const [rows,setRows]=useState<Product[]>([]);
  const [selected,setSelected]=useState<Product>();
  const [count,setCount]=useState("");
  const [reason,setReason]=useState("");
  const [error,setError]=useState("");
  const [checking,setChecking]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=window.setTimeout(()=>{
      accountRequest<Product[]>("/products?limit=25&q="+encodeURIComponent(search),{signal:controller.signal})
        .then(items=>{if(!controller.signal.aborted)setRows(items);})
        .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"Gagal memuat produk.");});
    },200);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[search]);
  async function review(event:FormEvent){
    event.preventDefault();if(!selected)return;
    setChecking(true);setError("");
    try{
      const fresh=await accountRequest<Product>("/products/"+encodeURIComponent(selected.id));
      if(fresh.stock!==selected.stock){setError("Stok berubah sejak pencatatan. Pilih ulang produk dan hitung kembali.");setSelected(undefined);return;}
      if(!await confirmDialog("Kirim hasil opname untuk persetujuan?"))return;
      await accountRequest("/stock-counts",{method:"POST",body:JSON.stringify({
        product_id:selected.id, expected_stock:selected.stock, physical_stock:Number(count), reason:reason.trim()
      })});
      setSelected(undefined);setCount("");setReason("");setError("Hasil opname terkirim untuk persetujuan.");
    }catch(e){setError(e instanceof Error?e.message:"Pemeriksaan stok gagal.");}
    finally{setChecking(false);}
  }
  const valid=/^\d+$/.test(count) && Number.isSafeInteger(Number(count));
  return <Modal title="Preview stock opname" onClose={onClose}>
    <form onSubmit={review} className="space-y-3">
      <label className="block text-sm">Cari produk<input value={search} onChange={e=>setSearch(e.target.value)} className="block w-full rounded border border-line bg-surface p-2" /></label>
      <label className="block text-sm">Produk<select value={selected?.id??""} onChange={e=>{setSelected(rows.find(row=>row.id===e.target.value));setCount("");setError("");}} className="block w-full rounded border border-line bg-surface p-2">
        <option value="">Pilih produk</option>{rows.map(row=><option key={row.id} value={row.id}>{row.name} · {row.sku}</option>)}</select></label>
      {selected && <p>Stok tercatat: {selected.stock}</p>}
      <label className="block text-sm">Jumlah fisik<input type="number" min="0" step="1" value={count} onChange={e=>setCount(e.target.value)} className="block w-full rounded border border-line bg-surface p-2" /></label>
      {selected && valid && <p>Selisih: {Number(count)-selected.stock}</p>}
      <label className="block text-sm">Alasan<textarea value={reason} onChange={e=>setReason(e.target.value)} className="block w-full rounded border border-line bg-surface p-2" /></label>
      {error && <p role="status" className="text-sm">{error}</p>}
      <p className="text-xs text-ink/60">Preview tidak mengubah stok. Pemeriksaan ulang belum menjamin stok tetap sama saat transaksi.</p>
      <button disabled={!selected || !valid || !reason.trim() || checking} className="rounded bg-teal px-4 py-2 text-white disabled:opacity-40">Periksa ulang</button>
    </form>
  </Modal>;
}
