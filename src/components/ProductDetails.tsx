import { ReactNode } from 'react';
import { InventoryRow } from './InventoryTable';
export default function ProductDetails({product,manager,busy,onEdit,render,labels}:{product:InventoryRow;manager:boolean;busy:boolean;onEdit:()=>void;render:(key:string,value:unknown)=>ReactNode;labels:Record<string,string>}){
 const fields=['name','sku','category','unit','stock','min_stock','stock_status','sell_price',...(manager?['buy_price','profit']:[]),'batch_count','expiration_status','is_active'];
 return <section className="min-w-0"><div className="mb-4 flex flex-wrap items-center justify-between gap-3"><h3 className="break-words font-bold">{String(product.name??'Produk')}</h3>{manager&&<button type="button" className="rounded-xl bg-teal px-4 py-2 text-sm font-semibold text-white disabled:opacity-50" disabled={busy} aria-busy={busy} onClick={onEdit}>{busy?'Memuat...':'Edit Produk'}</button>}</div>
  <dl className="grid min-w-0 gap-2 sm:grid-cols-2">{fields.map(key=><div key={key} className="min-w-0 rounded-xl bg-ink/5 px-3 py-2"><dt className="text-xs text-ink/60">{labels[key]??key}</dt><dd className="break-words text-sm font-semibold">{render(key,product[key])}</dd></div>)}
   <div className="min-w-0 rounded-xl bg-ink/5 px-3 py-2"><dt className="text-xs text-ink/60">Supplier</dt><dd className="break-words text-sm font-semibold">{product.supplier_id?String(product.supplier_name??'Supplier tidak tersedia')+(product.supplier_code?' · '+product.supplier_code:''):'Tanpa supplier'}</dd></div>
   {Boolean(product.qr_code)&&<div className="min-w-0 rounded-xl bg-ink/5 px-3 py-2"><dt className="text-xs text-ink/60">QR existing (tetap)</dt><dd className="break-all text-sm">{String(product.qr_code)}</dd></div>}
  </dl><p className="mt-3 text-xs text-ink/60">Stok dikelola melalui transaksi persediaan. Harga jual menggunakan product_prices; perubahan harga tidak mengubah transaksi lama.</p>
 </section>
}
