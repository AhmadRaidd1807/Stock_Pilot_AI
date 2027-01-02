import SearchCombobox from "./SearchCombobox";
import { Select } from "./SearchCombobox";
import { FormEvent, useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { Modal } from "./ui";

type Product = {id:string;name:string;sku:string;stock:number};
export default function StockCount({onClose}:{onClose:()=>void}) {
  const [selected,setSelected]=useState<Product>();
  const [count,setCount]=useState("");
  const [reason,setReason]=useState("");
  const [error,setError]=useState("");
  const [checking,setChecking]=useState(false);
  async function review(event:FormEvent){
    event.preventDefault();if(!selected)return;
    setChecking(true);setError("");
    try{
      const fresh=await accountRequest<Product>("/products/"+encodeURIComponent(selected.id));
      if(fresh.stock!==selected.stock){setError("Stok berubah sejak pencatatan. Pilih ulang produk dan hitung kembali.");setSelected(undefined);return;}
      setError("Stok masih sama saat diperiksa. Penyimpanan adjustment opname menunggu validasi stok atomik di database.");
    }catch(e){setError(e instanceof Error?e.message:"Pemeriksaan stok gagal.");}
    finally{setChecking(false);}
  }
  const valid=/^\d+$/.test(count) && Number.isSafeInteger(Number(count));
  return <Modal title="Preview stock opname" onClose={onClose}>
    <form onSubmit={review} className="space-y-3">
      <SearchCombobox source="products" label="Produk opname" value={selected?.id??''} onChange={(_,row)=>{setSelected(row as Product|undefined);setCount('');setError('')}}/>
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
