import { ReactNode } from 'react';
export type InventoryRow=Record<string,unknown>&{id:string};
type Props={rows:InventoryRow[];columns:string[];labels:Record<string,string>;manager:boolean;busy?:boolean;render:(key:string,value:unknown)=>ReactNode;onView:(row:InventoryRow)=>void;onEdit:(row:InventoryRow)=>void};
function ActionIcon({edit=false}:{edit?:boolean}){return <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d={edit?'M4 20h4L19 9l-4-4L4 16zM13 7l4 4':'M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z'}/>{!edit&&<circle cx="12" cy="12" r="2.5"/>}</svg>}
export default function InventoryTable({rows,columns,labels,manager,busy=false,render,onView,onEdit}:Props){
 function actions(row:InventoryRow){return <div className="inventory-actions"><button type="button" disabled={busy} className="inventory-action" title="Lihat Detail" aria-label={'Lihat Detail '+String(row.name??row.sku)} onClick={()=>onView(row)}><ActionIcon/><span className="sr-only">Lihat Detail</span></button>{manager&&<button type="button" disabled={busy} className="inventory-action inventory-edit" title="Edit Produk" aria-label={'Edit Produk '+String(row.name??row.sku)} onClick={()=>onEdit(row)}><ActionIcon edit/><span>Edit</span></button>}</div>}
 const core=['stock','min_stock','stock_status','sell_price','category','supplier_name'];
 return <>
  <div className="inventory-scroll" role="region" aria-label="Tabel Persediaan, geser untuk kolom lainnya" tabIndex={0}>
   <table className="inventory-table"><caption className="sr-only">Persediaan produk dengan kolom Aksi tetap di kanan</caption><thead><tr>{columns.map(key=><th scope="col" key={key}>{labels[key]}</th>)}<th scope="col" className="inventory-sticky-action">Aksi</th></tr></thead>
    <tbody>{rows.map(row=><tr key={row.id}>{columns.map(key=><td key={key} className={['name','category','supplier_name'].includes(key)?'inventory-text':''}>{render(key,row[key])}</td>)}<td className="inventory-sticky-action">{actions(row)}</td></tr>)}</tbody>
   </table>
  </div>
  <div className="inventory-cards">{rows.map(row=><article className="inventory-card" key={row.id} aria-label={'Produk '+String(row.name)}><div className="flex items-start justify-between gap-2"><div className="min-w-0"><h3 className="break-words font-bold">{String(row.name??'Produk')}</h3><p className="break-all text-xs text-ink/60">{String(row.sku??'-')}</p></div>{actions(row)}</div>
   <dl className="mt-3 grid min-w-0 grid-cols-2 gap-x-3 gap-y-2">{core.filter(key=>columns.includes(key)).map(key=><div className="min-w-0" key={key}><dt className="text-xs text-ink/60">{labels[key]}</dt><dd className="break-words text-sm">{render(key,row[key])}</dd></div>)}</dl>
   <details className="mt-3 border-t border-line pt-2"><summary className="cursor-pointer text-xs font-semibold text-teal">Informasi lainnya</summary><dl className="mt-2 grid grid-cols-2 gap-2">{columns.filter(key=>!core.includes(key)&&!['name','sku'].includes(key)).map(key=><div className="min-w-0" key={key}><dt className="text-xs text-ink/60">{labels[key]}</dt><dd className="break-words text-sm">{render(key,row[key])}</dd></div>)}</dl></details>
  </article>)}</div>
 </>
}
