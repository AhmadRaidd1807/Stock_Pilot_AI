import { FormEvent,useEffect,useRef,useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import SearchCombobox,{Select} from './SearchCombobox';
import Scanner from './Scanner';
import { Card,confirmDialog } from './ui';
import { accountRequest,AccountRequestError } from '../lib/accounts';
import { useAuth } from '../lib/auth';
import { stockInAttempt,stockInBody } from '../lib/stockIn';
import { rupiah } from '../lib/format';
type Product={id:string;name:string;sku:string;stock:number;unit:string;supplier_name?:string|null;supplier_id?:string|null;is_active?:boolean};
const control='block w-full rounded-xl border border-line bg-surface p-2 text-ink';
export default function ManualStockIn({standalone=false}:{standalone?:boolean}){
 const {user}=useAuth(),manager=user?.role==='Owner'||user?.role==='Admin';const [params]=useSearchParams();
 const [productId,setProductId]=useState(params.get('product_id')??''),[product,setProduct]=useState<Product|null>(null),[code,setCode]=useState('');
 const [qty,setQty]=useState('1'),[expiry,setExpiry]=useState(''),[price,setPrice]=useState(''),[currentPrice,setCurrentPrice]=useState<string|null>(null),[reason,setReason]=useState('Stok awal'),[note,setNote]=useState('');
 const [message,setMessage]=useState(''),[loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[scan,setScan]=useState(false),[pending,setPending]=useState(false),[revision,refresh]=useState(0);
 const attempt=useRef(stockInAttempt(()=>crypto.randomUUID())),lock=useRef(false),scanRequest=useRef<AbortController|null>(null);
 const today=new Date(Date.now()+7*60*60*1000).toISOString().slice(0,10);
 useEffect(()=>{setProduct(null);if(!productId||!manager)return;const controller=new AbortController();setLoading(true);
  void Promise.all([accountRequest<Product>('/products/'+encodeURIComponent(productId),{signal:controller.signal}),accountRequest<{sell_price:string|number}[]>('/product-prices?ids='+encodeURIComponent(productId),{signal:controller.signal})])
   .then(([row,prices])=>{if(controller.signal.aborted)return;if(!Number.isSafeInteger(row.stock)||row.stock<0)throw new Error('Saldo produk belum valid.');setProduct(row);setCurrentPrice(prices[0]?String(prices[0].sell_price):null)})
   .catch(e=>{if(!controller.signal.aborted)setMessage(e instanceof Error?e.message:'Produk belum dapat dimuat. Transaksi sebelumnya yang sukses tidak perlu diulang.')})
   .finally(()=>{if(!controller.signal.aborted)setLoading(false)});
  return()=>controller.abort();},[productId,manager,revision,user?.id]);
 useEffect(()=>()=>{scanRequest.current?.abort()},[user?.id]);
 async function lookup(value=code){if(pending||busy||loading||!manager)return;scanRequest.current?.abort();const controller=new AbortController();scanRequest.current=controller;setLoading(true);setMessage('');
  try{const found=await accountRequest<Product>('/product-identifiers/lookup?code='+encodeURIComponent(value.trim()),{signal:controller.signal});if(!controller.signal.aborted){setProductId(found.id);refresh(n=>n+1)}}
  catch(e){if(!controller.signal.aborted)setMessage(e instanceof Error?e.message:'Produk tidak ditemukan.')}
  finally{if(scanRequest.current===controller){scanRequest.current=null;setLoading(false)}}
 }
 async function submit(e:FormEvent){e.preventDefault();if(!product||product.id!==productId||lock.current||busy||loading||!manager)return;lock.current=true;
  try{const body=stockInBody(product,qty,expiry,reason,note,price,pending?'0000-01-01':today);
   if(!pending&&!await confirmDialog('Terima '+body.qty+' '+product.unit+' '+product.name+'? Stok '+product.stock+' → '+(product.stock+body.qty)+'.'))return;
   const request=attempt.current.prepare(body);setBusy(true);setPending(true);setMessage('');
   await accountRequest('/receiving/manual',{method:'POST',body:JSON.stringify(request)});
   attempt.current.clear();setPending(false);setPrice('');setQty('1');setNote('');setMessage('Stock-In berhasil. Batch otomatis dan stok sudah dicatat; harga lama dipertahankan jika harga baru kosong.');refresh(n=>n+1);
  }catch(e){if(e instanceof AccountRequestError&&e.status>=400&&e.status<500){setPending(false);attempt.current.clear()}setMessage(e instanceof Error?e.message:'Status stock-in belum terkonfirmasi. Ulangi data yang sama.');}
  finally{setBusy(false);lock.current=false}
 }
 if(!manager)return <p role="alert">Stock-In memerlukan Owner atau Admin.</p>;
 return <div className="min-w-0 space-y-4">{standalone&&<h1 className="text-2xl font-extrabold">Stock-In</h1>}<Card><h2 className="mb-3 font-bold">Penerimaan manual tanpa Purchase Order</h2>
  <SearchCombobox source="products" label="Produk" params={{active:'true'}} required value={productId} initialOption={product?.id===productId?{...product,code:product.sku}:{id:productId,name:'Memuat produk...'}} disabled={busy||pending||loading} onChange={id=>{setProductId(id);refresh(n=>n+1);setMessage('')}}/>
  <div className="mt-3 flex flex-wrap gap-2"><input aria-label="Kode produk stock-in" disabled={busy||pending} className={control+' min-w-0 flex-1'} value={code} onChange={e=>setCode(e.target.value)} onKeyDown={e=>{if(e.key==='Enter'){e.preventDefault();void lookup()}}} placeholder="Scan SKU / identifier / QR lalu Enter"/><button type="button" disabled={busy||pending||loading} onClick={()=>void lookup()}>Cari kode</button><button type="button" disabled={busy||pending} onClick={()=>setScan(true)}>Kamera</button></div>
  {scan&&<Scanner onClose={()=>setScan(false)} onScan={value=>{setScan(false);setCode(value);void lookup(value)}}/>}
  {loading&&<p role="status">Memuat produk dan harga existing...</p>}{pending&&<p role="alert">Status penerimaan perlu dipastikan. Data dikunci; ulangi dengan kunci yang sama. Jangan muat ulang halaman sebelum status dipastikan.</p>}{message&&<p role="status" className="my-3">{message}</p>}
  {product&&<form onSubmit={submit} className="mt-3 grid gap-3 sm:grid-cols-2"><dl className="grid grid-cols-2 gap-2 rounded-xl bg-ink/5 p-3 text-sm sm:col-span-2"><div><dt>Produk</dt><dd>{product.name} / {product.sku}</dd></div><div><dt>Supplier</dt><dd>{product.supplier_name??(product.supplier_id?'Supplier tidak tersedia':'Tanpa supplier')}</dd></div><div><dt>Stok saat ini</dt><dd>{product.stock} {product.unit}</dd></div><div><dt>Harga jual existing</dt><dd>{currentPrice===null?'Belum ditetapkan':rupiah(Number(currentPrice))}</dd></div></dl>
   <label>Quantity barang masuk<input required type="number" min={1} max={100000} step={1} disabled={busy||pending} className={control} value={qty} onChange={e=>setQty(e.target.value)}/></label>
   <label>Kedaluwarsa batch<input required type="date" min={pending?undefined:today} disabled={busy||pending} className={control} value={expiry} onChange={e=>setExpiry(e.target.value)}/></label>
   <label>Batch code<input readOnly className={control+' bg-ink/5'} value="Dihasilkan otomatis oleh sistem"/></label>
   <label>Harga jual baru (opsional)<input type="number" min={0} step="0.01" disabled={busy||pending} className={control} value={price} onChange={e=>setPrice(e.target.value)}/><span className="text-xs text-ink/60">Kosong mempertahankan harga existing.</span></label>
   <label>Sumber penerimaan<Select aria-label="Sumber penerimaan" disabled={busy||pending} value={reason} onChange={e=>setReason(e.target.value)}>{['Stok awal','Pembelian tanpa PO','Retur layak jual','Sumber lain yang sah'].map(item=><option key={item} value={item}>{item}</option>)}</Select></label>
   <label>Catatan<input maxLength={180} disabled={busy||pending} className={control} value={note} onChange={e=>setNote(e.target.value)}/></label>
   <p className="rounded-xl bg-teal/10 p-3 text-sm sm:col-span-2">Preview stok: {product.stock} → {product.stock+(Number.isSafeInteger(Number(qty))&&Number(qty)>0?Number(qty):0)} {product.unit}. Stok hanya berubah setelah berhasil. Tanggal kedaluwarsa wajib sesuai kontrak batch database; saldo lama tanpa batch perlu direkonsiliasi pengelola.</p>
   <button disabled={busy||loading} className="rounded-xl bg-teal p-3 font-semibold text-white sm:col-span-2">{busy?'Menyimpan...':pending?'Pastikan / ulangi Stock-In':'Konfirmasi Stock-In'}</button>
  </form>}
 </Card></div>
}
