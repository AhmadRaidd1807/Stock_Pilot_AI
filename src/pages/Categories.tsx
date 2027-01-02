import { Select } from "../components/SearchCombobox";
import { FormEvent,useEffect,useState } from 'react';
import { accountRequest } from '../lib/accounts';
import { useAuth } from '../lib/auth';
import { Card,Modal } from '../components/ui';
export type Category={id:string;code:string;name:string;description:string;is_active:boolean;product_count:number};
export default function Categories(){
 const {user}=useAuth();const manager=user?.role!=='Staf';
 const [rows,setRows]=useState<Category[]>([]),[q,setQ]=useState(''),[status,setStatus]=useState(''),[page,setPage]=useState(0),[rev,refresh]=useState(0);
 const [form,setForm]=useState<Partial<Category>|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true);
 useEffect(()=>{const controller=new AbortController();setLoading(true);setError('');const timer=setTimeout(()=>{
 accountRequest<Category[]>('/categories?limit=26&offset='+page*25+'&q='+encodeURIComponent(q)+(status?'&active='+status:''),{signal:controller.signal})
 .then(setRows).catch(e=>{if(!controller.signal.aborted)setError(e.message)}).finally(()=>{if(!controller.signal.aborted)setLoading(false)});
 },200);return()=>{clearTimeout(timer);controller.abort()};},[q,status,page,rev]);
 async function save(e:FormEvent){e.preventDefault();if(!form)return;setBusy(true);setError('');try{
 await accountRequest('/categories'+(form.id?'/'+form.id:''),{method:form.id?'PATCH':'POST',body:JSON.stringify({name:form.name,description:form.description??'',...(form.id?{is_active:form.is_active}:{})})});setForm(null);refresh(n=>n+1);
 }catch(e){setError(e instanceof Error?e.message:'Gagal menyimpan kategori.')}finally{setBusy(false)}}
 return <div className="space-y-4"><div className="flex flex-wrap justify-between gap-3"><h1 className="text-2xl font-extrabold">Kategori Produk</h1>{manager&&<button className="rounded-xl bg-teal px-4 py-2 text-white" onClick={()=>setForm({name:'',description:'',is_active:true})}>Tambah kategori</button>}</div>
 <Card><div className="flex flex-wrap gap-3"><input aria-label="Cari kategori" className="rounded border border-line bg-surface p-2" value={q} placeholder="Cari kategori" onChange={e=>{setQ(e.target.value);setPage(0)}}/><Select aria-label="Status kategori" className="rounded border border-line bg-surface p-2" value={status} onChange={e=>{setStatus(e.target.value);setPage(0)}}><option value="">Semua status</option><option value="true">Aktif</option><option value="false">Nonaktif</option></Select></div></Card>
 {error&&<p role="alert" className="text-alert">{error}</p>}
 <Card>{loading?<p role="status">Memuat kategori...</p>:!rows.length?<p>Belum ada kategori yang cocok.</p>:<ul className="divide-y divide-line">{rows.slice(0,25).map(row=><li key={row.id} className="flex flex-wrap justify-between gap-3 py-3"><div><b>{row.name}</b><p className="text-sm text-ink/60">{row.code} / {row.product_count} produk / {row.is_active?'Aktif':'Nonaktif'}</p><p className="text-sm">{row.description}</p></div>{manager&&<button className="text-teal" onClick={()=>setForm(row)}>Edit / status</button>}</li>)}</ul>}
 <div className="mt-3 flex gap-4"><button disabled={page===0||loading} onClick={()=>setPage(n=>n-1)}>Sebelumnya</button><span>{page+1}</span><button disabled={rows.length<=25||loading} onClick={()=>setPage(n=>n+1)}>Berikutnya</button></div></Card>
 {form&&<Modal title={form.id?'Edit kategori':'Kategori baru'} onClose={()=>{if(!busy)setForm(null)}}><form onSubmit={save} className="grid gap-4"><label>Nama<input required maxLength={120} className="block w-full rounded border border-line bg-surface p-2" value={form.name} onChange={e=>setForm({...form,name:e.target.value})}/></label><label>Deskripsi<textarea maxLength={1000} className="block w-full rounded border border-line bg-surface p-2" value={form.description} onChange={e=>setForm({...form,description:e.target.value})}/></label>{form.id&&<label><input type="checkbox" checked={form.is_active} onChange={e=>setForm({...form,is_active:e.target.checked})}/> Kategori aktif</label>}<p className="text-sm">Kategori nonaktif tetap terlihat pada produk lama dan tidak dapat dipilih untuk produk baru.</p><button disabled={busy} className="rounded bg-teal p-2 text-white">Simpan</button></form></Modal>}</div>
}
