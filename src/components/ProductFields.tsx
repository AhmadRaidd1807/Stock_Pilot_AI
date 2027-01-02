import { Select } from "./SearchCombobox";
import { productMargin } from '../lib/productForm';
import SearchCombobox from './SearchCombobox';
const ctl='block w-full rounded-xl border border-line bg-surface px-3.5 py-2 text-sm text-ink outline-none focus:border-teal focus:ring-2 focus:ring-teal/20';
export default function ProductFields({form,editing,manager,busy,set,productId=''}:{productId?:string;form:Record<string,string>;editing:boolean;manager:boolean;busy:boolean;set:(key:string,value:string)=>void}){
 const margin=manager?productMargin(form.buy_price??'',form.sell_price??''):null;
 return <>
  <label className="block text-sm font-semibold">Nama produk<input required maxLength={240} disabled={busy} className={ctl} value={form.name} onChange={e=>set('name',e.target.value)}/></label>
  <label className="block text-sm font-semibold">SKU<input readOnly aria-readonly="true" className={ctl+' bg-ink/5'} value={editing?form.sku:''} placeholder="Dihasilkan otomatis oleh sistem"/><span className="mt-1 block text-xs font-normal text-ink/60">{editing?'SKU permanen; tidak dapat diubah.':'Dihasilkan otomatis oleh sistem'}</span></label>
  <SearchCombobox source="categories" label="Kategori" value={form.category_id||''} legacyLabel={editing?form.category||'':''} required={!editing||!!form.category_id} disabled={busy} onChange={(value,row)=>{set('category_id',value);if(row)set('category',row.name)}}/>
  <SearchCombobox source="suppliers" label="Supplier" value={form.supplier_id||''} disabled={busy} onChange={value=>set('supplier_id',value)}/>
  <label className="block text-sm font-semibold">Satuan<Select aria-label="Satuan produk" required disabled={busy} value={form.unit} onChange={e=>set('unit',e.target.value)}>{Array.from(new Set(['pcs','kg','g','liter','ml','box','pack','karton','dus','botol','sachet',form.unit].filter(Boolean))).map(unit=><option key={unit} value={unit}>{unit}</option>)}</Select></label>
  <label className="block text-sm font-semibold">Minimum stok<input required type="number" min={0} max={2147483647} step={1} disabled={busy} className={ctl} value={form.min_stock} onChange={e=>set('min_stock',e.target.value)}/></label>
  {manager&&<label className="block text-sm font-semibold">Harga beli<input required type="number" min={0} step="0.01" disabled={busy} className={ctl} value={form.buy_price} onChange={e=>set('buy_price',e.target.value)}/></label>}
  {manager&&<label className="block text-sm font-semibold">Harga jual (opsional)<input type="number" min={0} step="0.01" disabled={busy} className={ctl} value={form.sell_price??''} onChange={e=>set('sell_price',e.target.value)}/><span className="mt-1 block text-xs font-normal text-ink/60">Kosong: {editing?'pertahankan harga sebelumnya':'belum ditetapkan; belum dapat dijual di POS'}.</span></label>}
  {manager&&<p className="rounded-xl bg-teal/10 px-4 py-2 text-sm md:col-span-2">{margin?'Keuntungan per unit: Rp '+margin.amount+' · Margin: '+(margin.margin===null?'tidak tersedia (harga jual 0)':margin.margin+'%'):'Isi harga beli dan harga jual untuk melihat keuntungan dan margin.'}</p>}
  <label className="block text-sm font-semibold">{editing?'Stok saat ini':'Stok awal'}<input readOnly className={ctl+' bg-ink/5'} value={editing?form.stock??'0':'0'}/></label>
  {editing&&<label className="block text-sm font-semibold">Status produk<Select aria-label="Status produk" disabled={busy} className={ctl} value={form.is_active} onChange={e=>set('is_active',e.target.value)}><option value="true">Aktif</option><option value="false">Nonaktif</option></Select></label>}
  {editing&&productId&&<label className="block min-w-0 text-sm font-semibold md:col-span-2">QR permanen<input readOnly className={ctl+' bg-ink/5'} value={'STOCKPILOT:PRODUCT:v1:'+productId}/>{form.qr_code&&<span className="mt-1 block break-all text-xs font-normal">QR existing (tetap): {form.qr_code}</span>}</label>}
  <p className="rounded-xl bg-teal/10 px-4 py-3 text-sm md:col-span-2">Harga jual tersimpan di product_prices dan juga dapat diperbarui melalui Stock-In. SKU, QR permanen, dan stok tidak diubah dari formulir Edit.</p>
 </>
}
