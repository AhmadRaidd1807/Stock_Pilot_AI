import { FormEvent, useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { Card } from "../components/ui";

type Module = "products" | "suppliers" | "batches" | "stock-movements" | "sales";
type Row = Record<string, unknown> & { id: string };
const labels: Record<string,string> = { sku:"SKU",name:"Nama",category:"Kategori",unit:"Satuan",supplier_id:"Supplier",buy_price:"Harga beli",min_stock:"Minimum stok",qr_code:"QR",contact:"Kontak",lead_time_days:"Lead time (hari)",moq:"MOQ",product_id:"Produk",batch_code:"Kode batch",expiry_date:"Kedaluwarsa",batch_id:"Batch",type:"Jenis",qty:"Jumlah",reason:"Alasan",unit_price:"Harga jual",sold_on:"Tanggal penjualan",stock:"Stok",stock_status:"Status stok",created_at:"Dicatat",products:"Produk",status:"Status batch"};
const modules: Record<Module,{title:string;fields:string[];columns:string[]}> = {
 products:{title:"Persediaan",fields:["sku","name","category","unit","supplier_id","buy_price","min_stock","qr_code"],columns:["sku","name","category","stock","min_stock","stock_status"]},
 suppliers:{title:"Supplier",fields:["name","contact","lead_time_days","moq"],columns:["name","contact","lead_time_days","moq"]},
 batches:{title:"Batch barang",fields:["product_id","batch_code","expiry_date"],columns:["batch_code","product_id","expiry_date","qty","status"]},
 "stock-movements":{title:"Pergerakan stok",fields:["product_id","batch_id","type","qty","reason"],columns:["created_at","products","type","qty","reason"]},
 sales:{title:"Penjualan",fields:["product_id","batch_id","qty","unit_price","sold_on"],columns:["sold_on","products","qty","unit_price"]}
};
const ctl="rounded-lg border border-line bg-white px-3 py-2 text-sm";
function display(value:unknown):string {
 if(value===null || value===undefined) return "—";
 if(typeof value==="object")return Object.values(value).join(" · ");
 return String(value);
}
function Picker({source,value,onChange,product}:{source:string;value:string;onChange:(v:string,row?:Row)=>void;product?:string}){
 const [q,search]=useState(""); const [rows,setRows]=useState<Row[]>([]); const [err,setErr]=useState("");
 useEffect(()=>{const c=new AbortController();setRows([]);setErr("");
 const t=setTimeout(()=>accountRequest<Row[]>("/"+source+"?limit=25&q="+encodeURIComponent(q)+(product?"&product_id="+product:""),{signal:c.signal})
 .then(r=>{if(!c.signal.aborted)setRows(r)}).catch(e=>{if(!c.signal.aborted)setErr(e.message)}),180);
 return ()=>{clearTimeout(t);c.abort()};},[source,q,product]);
 return <div><input aria-label={"Cari "+source} className={ctl} placeholder="Cari pilihan" value={q} onChange={e=>search(e.target.value)}/><select aria-label={"Pilih "+source} className={ctl} value={value} onChange={e=>onChange(e.target.value,rows.find(r=>r.id===e.target.value))}><option value="">Pilih…</option>{value&&!rows.some(r=>r.id===value)&&<option value={value}>{value}</option>}{rows.map(r=><option key={r.id} value={r.id}>{display(r.name??r.batch_code)} {String(r.sku??"")}</option>)}</select>{err&&<p role="alert">{err}</p>}</div>;
}
export default function Operations({module}:{module:Module}){
 const {user}=useAuth(), cfg=modules[module], manager=user?.role!=="Staf", tx=module==="sales"||module==="stock-movements";
 const [query,setQuery]=useState<Record<string,string>>(() => Object.fromEntries(new URLSearchParams(window.location.search))),[page,setPage]=useState(0),[rev,refresh]=useState(0);
 const [rows,setRows]=useState<Row[]>([]),[loading,load]=useState(true),[error,fail]=useState("");
 const [form,setForm]=useState<Record<string,string>|null>(null),[id,edit]=useState(""),[detail,show]=useState<Row|null>(null);
 const [busy,save]=useState(false),[msg,message]=useState(""),[key,setKey]=useState(""),[balance,setBalance]=useState<number>();
 const set=(k:string,v:string)=>setForm(f=>({...f,[k]:v}));
 const filter=(k:string,v:string)=>{setPage(0);setQuery(q=>({...q,[k]:v}))};
 useEffect(()=>{const c=new AbortController();load(true);fail("");
 const params=new URLSearchParams(Object.entries(query).filter(([,v])=>v));params.set("offset",String(page*20));params.set("limit","21");
 accountRequest<Row[]>("/"+module+"?"+params,{signal:c.signal}).then(r=>{if(!c.signal.aborted)setRows(r)}).catch(e=>{if(!c.signal.aborted)fail(e.message)}).finally(()=>{if(!c.signal.aborted)load(false)});
 return ()=>c.abort();},[module,page,query,rev]);
 function open(row?:Row){edit(row?.id??"");message("");setBalance(undefined);setKey(crypto.randomUUID());setForm(Object.fromEntries(cfg.fields.map(k=>[k,String(row?.[k]??({unit:"pcs",moq:1,lead_time_days:3,min_stock:0,buy_price:0,type:"in",sold_on:new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jakarta"})} as Record<string,unknown>)[k]??"")])));}
 async function submit(e:FormEvent){e.preventDefault();if(!form||busy)return;
 const body:Record<string,unknown>={...form};for(const k of ["category","supplier_id","qr_code","contact","reason","batch_id"])if(body[k]==="")body[k]=null;
 if(id&&module==="batches")delete body.product_id;
 if(tx){body.request_id=key;if(!window.confirm("Catat "+form.qty+" unit untuk produk yang dipilih?"))return;}
 save(true);message("");try{await accountRequest("/"+module+(id?"/"+id:""),{method:id?"PATCH":"POST",body:JSON.stringify(body)});setForm(null);show(null);message("Data berhasil disimpan.");refresh(n=>n+1)}catch(e){message(e instanceof Error?e.message:"Gagal menyimpan.")}finally{save(false)}}
 return <div className="space-y-4"><h1 className="text-2xl font-extrabold">{cfg.title}</h1>
 <div className="flex flex-wrap gap-2"><input className={ctl} aria-label="Cari" placeholder="Cari" value={query.q??""} onChange={e=>filter("q",e.target.value)}/>
 {module==="products"&&<><input className={ctl} placeholder="Kategori" aria-label="Kategori" onChange={e=>filter("category",e.target.value)}/><select className={ctl} aria-label="Kondisi stok" onChange={e=>filter("stock_status",e.target.value)}>{["","aman","rendah","habis"].map(i=><option key={i} value={i}>{i||"Semua kondisi"}</option>)}</select><Picker source="suppliers" value={query.supplier_id??""} onChange={v=>filter("supplier_id",v)}/></>}
 {module==="suppliers"&&<input type="number" min="0" className={ctl} placeholder="Maks. lead time" aria-label="Maksimum lead time" onChange={e=>filter("max_lead_days",e.target.value)}/>}
 {(tx||module==="batches")&&<><Picker source="products" value={query.product_id??""} onChange={v=>filter("product_id",v)}/>{["start","end"].map(k=><label key={k}>{k==="start"?"Dari":"Sampai"} <input className={ctl} type="date" onChange={e=>filter(k,e.target.value)}/></label>)}</>}
 {module==="stock-movements"&&<select aria-label="Jenis transaksi" className={ctl} onChange={e=>filter("type",e.target.value)}>{["","in","out","adjustment"].map(k=><option key={k} value={k}>{k||"Semua jenis"}</option>)}</select>}
 {!tx&&<select aria-label="Urutkan" className={ctl} onChange={e=>filter("sort",e.target.value)}>{(module==="products"?["name","sku","stock"]:module==="suppliers"?["name","lead_time_days","moq"]:["expiry_date","batch_code","qty"]).map(k=><option key={k} value={k}>Urut {labels[k]}</option>)}</select>}
 <button className={ctl} onClick={()=>refresh(n=>n+1)}>Muat ulang</button>{(manager||tx)&&<button className={ctl+" bg-teal font-bold"} onClick={()=>open()}>Tambah</button>}</div>
 {msg&&<p role="status">{msg}</p>}{form&&<Card><form onSubmit={submit} className="grid gap-3 md:grid-cols-2">{cfg.fields.filter(k=>!(id&&module==="batches"&&k==="product_id")).map(k=><div key={k}><label className="block">{labels[k]}
 {k.endsWith("_id")?<Picker source={k==="product_id"?"products":k==="batch_id"?"batches":"suppliers"} value={form[k]} product={k==="batch_id"?form.product_id:undefined} onChange={(v,r)=>{set(k,v);if(k==="product_id"){if(tx)set("batch_id","");setBalance(Number(r?.stock??0))}}}/>:
 k==="type"?<select className={ctl} value={form[k]} onChange={e=>set(k,e.target.value)}>{(manager?["in","out","adjustment"]:["in","out"]).map(t=><option key={t}>{t}</option>)}</select>:
 <input className={ctl+" block w-full"} type={["sold_on","expiry_date"].includes(k)?"date":["qty","unit_price","buy_price","min_stock","lead_time_days","moq"].includes(k)?"number":"text"} step={k.endsWith("price")?"0.01":undefined} required={!["contact","qr_code","category","reason"].includes(k)||(k==="reason"&&form.type==="adjustment")} value={form[k]} onChange={e=>set(k,e.target.value)}/>}</label></div>)}
 {tx&&balance!==undefined&&<p>Stok {balance} → {balance+Number(form.qty||0)*(module==="sales"||form.type==="out"?-1:1)}{module==="sales"&&" · Total Rp "+Number(form.qty)*Number(form.unit_price)}</p>}
 <div><button className={ctl} disabled={busy}>Simpan</button> <button className={ctl} type="button" disabled={busy} onClick={()=>setForm(null)}>Batal</button></div></form></Card>}
 {detail&&<Card><dl>{Object.entries(detail).map(([k,v])=><div key={k}><dt className="inline font-semibold">{labels[k]??k} </dt><dd className="inline">{display(v)}</dd></div>)}</dl>{module==="suppliers"&&<a className={ctl} href={"/persediaan?supplier_id="+detail.id}>Lihat produk supplier</a>}<button className={ctl} onClick={()=>show(null)}>Tutup</button></Card>}
 <Card>{loading?<p role="status">Memuat…</p>:error?<p role="alert">{error}</p>:!rows.length?<p>Belum ada data yang cocok.</p>:<div className="overflow-auto"><table className="w-full text-left text-sm"><thead><tr>{cfg.columns.map(k=><th key={k}>{labels[k]}</th>)}<th>Detail</th></tr></thead><tbody>{rows.slice(0,20).map(r=><tr className="border-t border-line" key={r.id}>{cfg.columns.map(k=><td key={k} className="p-2">{display(r[k])}</td>)}<td><button className={ctl} onClick={()=>show(r)}>Lihat</button>{manager&&!tx&&<button className={ctl} onClick={()=>open(r)}>Edit</button>}</td></tr>)}</tbody></table></div>}
 <div className="mt-3 flex gap-2"><button disabled={!page||loading} onClick={()=>setPage(page-1)}>Sebelumnya</button><span>{page+1}</span><button disabled={loading||!!error||rows.length<=20} onClick={()=>setPage(page+1)}>Berikutnya</button></div></Card></div>
}
