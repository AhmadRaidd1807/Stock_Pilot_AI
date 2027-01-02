import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import Scanner from "../components/Scanner";
import StockCount from "../components/StockCount";
import { Receipt, ReceiptData, SalesCart, VoidSale } from "../components/SalesCart";
import ProductLabel from "../components/ProductLabel";
import ProductPhotoPreview from "../components/ProductPhotoPreview";
import { rupiah } from "../lib/format";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { Badge, Card, Skeleton, ButtonSpinner, Modal, ReloadButton, confirmDialog } from "../components/ui";

type Module = "products" | "suppliers" | "batches" | "stock-movements" | "sales";
type Row = Record<string, unknown> & { id: string };
const labels: Record<string,string> = { sku:"SKU",name:"Nama",category:"Kategori",unit:"Satuan",supplier_id:"Supplier",buy_price:"Harga beli",sell_price:"Harga jual",profit:"Keuntungan",min_stock:"Minimum stok",qr_code:"QR",contact:"Kontak",lead_time_days:"Lead time (hari)",moq:"MOQ",product_id:"Produk",batch_code:"Kode batch",expiry_date:"Kedaluwarsa",batch_id:"Batch",type:"Jenis",qty:"Jumlah",reason:"Alasan",unit_price:"Harga jual",sold_on:"Tanggal penjualan",stock:"Stok",stock_status:"Status stok",created_at:"Dicatat",products:"Produk",status:"Status batch"};
const modules: Record<Module,{title:string;fields:string[];columns:string[]}> = {
 products:{title:"Persediaan",fields:["sku","name","category","unit","supplier_id","buy_price","sell_price","min_stock","qr_code"],columns:["sku","name","category","stock","min_stock","stock_status"]},
 suppliers:{title:"Supplier",fields:["name","contact","lead_time_days","moq"],columns:["name","contact","lead_time_days","moq"]},
 batches:{title:"Batch barang",fields:["product_id","batch_code","expiry_date"],columns:["batch_code","product_id","expiry_date","qty","status"]},
 "stock-movements":{title:"Pergerakan stok",fields:["product_id","batch_id","type","qty","reason"],columns:["created_at","products","type","qty","reason"]},
 sales:{title:"Penjualan",fields:["product_id","batch_id","qty","unit_price","sold_on"],columns:["sold_on","products","qty","unit_price"]}
};
const ctl="rounded-xl border border-line bg-surface/80 px-3.5 py-2 text-sm outline-none transition focus:border-teal focus:ring-2 focus:ring-teal/20 dark:bg-surface dark:text-ink";
const btn="inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-sm font-semibold transition duration-200 hover:-translate-y-0.5 hover:shadow-md active:translate-y-0 active:scale-95 disabled:pointer-events-none disabled:opacity-40";
const primary=btn+" bg-teal text-white", soft=btn+" bg-teal/10 text-teal", ghost=btn+" border border-line bg-surface text-ink";
const ICON={add:"M12 5v14M5 12h14",reload:"M20 11a8 8 0 1 0-2 6M20 4v7h-7",view:"M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z",edit:"M4 20h4L19 9l-4-4L4 16zM13 7l4 4",save:"M5 12l5 5 9-10",close:"M6 6l12 12M18 6L6 18",prev:"M15 6l-6 6 6 6",next:"M9 6l6 6-6 6"};
const Icon=({name}:{name:keyof typeof ICON})=><svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICON[name]}/></svg>;
const words:Record<string,string>={in:"Masuk",out:"Keluar",adjustment:"Penyesuaian",aman:"Aman",rendah:"Rendah",habis:"Habis"};
const numeric=["stock","min_stock","qty","moq","lead_time_days","unit_price","buy_price","sell_price"];
// Keuntungan per unit = harga jual - harga beli.
function profit(buy:unknown,sell:unknown){
 if(buy===null||buy===undefined||buy===""||sell===null||sell===undefined||sell==="")return null;
 const b=Number(buy),s=Number(sell);
 return Number.isFinite(b)&&Number.isFinite(s)?{amount:s-b,percent:b>0?Math.round((s-b)/b*100):null}:null;
}
// QR langsung muncul saat kode diketik, tinggal dipindai.
function QrPreview({value}:{value:string}){
 const [image,setImage]=useState("");
 useEffect(()=>{let active=true;setImage("");
  if(value)import("qrcode").then(m=>m.toDataURL(value,{errorCorrectionLevel:"M",margin:4,width:400})).then(data=>{if(active)setImage(data)}).catch(()=>{});
  return ()=>{active=false};},[value]);
 return <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed border-line p-4 text-center md:col-span-2">
  {image?<><img src={image} alt={"QR untuk "+value} className="reveal size-44 max-w-full rounded-xl bg-white p-1"/><code className="max-w-full break-all text-xs">{value}</code><a href={image} download={"qr-"+value+".png"} className="text-sm font-semibold text-teal">Unduh QR</a></>:<span className="text-sm text-ink/55">Isi SKU atau QR, kodenya langsung muncul di sini.</span>}
  {image&&<span className="text-xs text-ink/55">Simpan produk dulu supaya kode ini dikenali saat dipindai.</span>}
 </div>;
}
function cell(key:string,value:unknown,restricted=false):ReactNode{
 if(key==="profit"){
  const result=value as ReturnType<typeof profit>;
  if(!result)return <span className="text-ink/30">—</span>;
  return <Badge tone={result.amount>0?"ok":result.amount<0?"bad":"warn"}>{(result.amount<0?"Rugi ":"+")+rupiah(Math.abs(result.amount))}{result.percent!==null&&" ("+result.percent+"%)"}</Badge>;
 }
 if(key==="unit_price"||key==="buy_price"||key==="sell_price") {
  if (restricted) return "Terbatas";
  if (value === null || value === undefined || value === "") return "Tidak tersedia";
  const amount = Number(value);
  return Number.isFinite(amount) ? rupiah(amount) : "Data tidak valid";
 }
 const text=display(value);
 if(text==="—")return <span className="text-ink/30">—</span>;
 if(key==="stock_status"||key==="status")return <Badge tone={/habis|^kedaluwarsa/i.test(text)?"bad":/rendah|hampir|segera|mendekati/i.test(text)?"warn":"ok"}>{words[text]??text}</Badge>;
 if(key==="type")return <Badge tone={text==="in"?"ok":text==="out"?"warn":"mute"}>{words[text]??text}</Badge>;
 if(["created_at","sold_on","expiry_date"].includes(key))return new Date(text.length===10?text+"T00:00:00":text).toLocaleDateString("id-ID",{day:"numeric",month:"short",year:"numeric"});
 return text;
}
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
 return <div className="flex flex-wrap gap-2"><input aria-label={"Cari "+source} className={ctl} placeholder="Cari pilihan" value={q} onChange={e=>search(e.target.value)}/><select aria-label={"Pilih "+source} className={ctl} value={value} onChange={e=>onChange(e.target.value,rows.find(r=>r.id===e.target.value))}><option value="">Pilih…</option>{value&&!rows.some(r=>r.id===value)&&<option value={value}>{value}</option>}{rows.map(r=><option key={r.id} value={r.id}>{display(r.name??r.batch_code)} {String(r.sku??"")}</option>)}</select>{err&&<p role="alert">{err}</p>}</div>;
}
export default function Operations({module}:{module:Module}){
 const {user}=useAuth(), cfg=modules[module], manager=user?.role==="Owner"||user?.role==="Admin", tx=module==="sales"||module==="stock-movements";
 const [query,setQuery]=useState<Record<string,string>>(() => Object.fromEntries(new URLSearchParams(window.location.search))),[page,setPage]=useState(0),[rev,refresh]=useState(0);
 const [rows,setRows]=useState<Row[]>([]),[loading,load]=useState(true),[error,fail]=useState("");
 const [form,setForm]=useState<Record<string,string>|null>(null),[id,edit]=useState(""),[detail,show]=useState<Row|null>(null);
 const [busy,save]=useState(false),[msg,message]=useState(""),[key,setKey]=useState(""),[balance,setBalance]=useState<number>();
 const scanController=useRef<AbortController|null>(null);
 const generation=useRef(0);
 useEffect(()=>{generation.current++;scanController.current?.abort();return ()=>{generation.current++;scanController.current?.abort();};},[user?.id,user?.role,module]);
 const [unknownCode,setUnknownCode]=useState("");
 const [counting,setCounting]=useState(false);
 const [cart,setCart]=useState(false),[receipt,setReceipt]=useState<ReceiptData|null>(null),[voiding,setVoiding]=useState<Row|null>(null);
 async function openReceipt(r:Row){message("");
  try{const data=await accountRequest<{receipt_id:string;lines:{qty:number;unit_price:string;sold_on:string;products:{name:string}}[]}>("/sales/"+r.id+"/receipt");
   setReceipt({id:data.receipt_id,date:data.lines[0].sold_on,lines:data.lines.map(l=>({name:l.products.name,qty:l.qty,price:Number(l.unit_price)}))});
  }catch(e){message(e instanceof Error?e.message:"Struk tidak dapat dimuat.");}}
 const [scanner,setScanner]=useState(false); const [scanBusy,setScanBusy]=useState(false);
 const [fefo,setFefo]=useState<Row[]>([]);
 const [names,setNames]=useState<Record<string,string>>({});
 useEffect(()=>{if(module!=="batches")return;const c=new AbortController();
 accountRequest<Row[]>("/products?limit=100",{signal:c.signal}).then(r=>{if(!c.signal.aborted)setNames(Object.fromEntries(r.map(x=>[x.id,String(x.name)])))}).catch(()=>{});
 return ()=>c.abort();},[module,rev]);
 useEffect(()=>{
  setFefo([]);
  if(!tx || !form?.product_id || (module==="stock-movements" && form.type!=="out"))return;
  const c=new AbortController();
  accountRequest<{batch:Row|null}>("/smart-inventory/fefo?product_id="+encodeURIComponent(form.product_id),{signal:c.signal})
   .then(result=>{if(!c.signal.aborted)setFefo(result.batch?[result.batch]:[]);})
   .catch(()=>{if(!c.signal.aborted)setFefo([])});
  return ()=>c.abort();
 },[tx,module,form?.product_id,form?.type]);
// Harga jual disimpan di tabel product_prices (migrasi 015).
 const [prices,setPrices]=useState<Record<string,number>>({});
 useEffect(()=>{setPrices({});
  if(module!=="products"||!manager||!rows.length)return;let active=true;
  accountRequest<{product_id:string;sell_price:number}[]>("/prices?ids="+rows.map(r=>r.id).join(","))
   .then(data=>{if(active)setPrices(Object.fromEntries(data.map(p=>[p.product_id,Number(p.sell_price)])));})
   .catch(()=>{if(active)message("Harga jual belum bisa dimuat.");});
  return ()=>{active=false};},[module,rows]);
 const priced=(r:Row):Row=>module!=="products"?r:{...r,sell_price:prices[r.id],...(manager?{profit:profit(r.buy_price,prices[r.id])}:{})};
 const columns=module!=="products"?cfg.columns:["sku","name","stock","stock_status",...(manager?["buy_price","sell_price","profit"]:["sell_price"])];
 // Isi otomatis harga jual saat produk dipilih di form penjualan.
 useEffect(()=>{
  if(module!=="sales"||!form?.product_id||!manager)return;let active=true;
  accountRequest<{sell_price:number}[]>("/prices?ids="+form.product_id).then(([data])=>{
   if(active)setForm(f=>f?{...f,unit_price:data?String(data.sell_price):""}:f);}).catch(()=>{if(active)message("Harga jual belum bisa dimuat.");});
  return ()=>{active=false};},[module,form?.product_id]);
 const show_=(k:string,v:unknown)=>cell(k,k==="product_id"?names[String(v)]??v:v,user?.role === "Staf" && (k === "unit_price" || k === "buy_price"));
 const set=(k:string,v:string)=>setForm(f=>({...f,[k]:v}));
 const filter=(k:string,v:string)=>{setPage(0);setQuery(q=>({...q,[k]:v}))};
 useEffect(()=>{const c=new AbortController();load(true);fail("");
 const params=new URLSearchParams(Object.entries(query).filter(([,v])=>v));params.set("offset",String(page*20));params.set("limit","21");
 accountRequest<Row[]>("/"+module+"?"+params,{signal:c.signal}).then(r=>{if(!c.signal.aborted)setRows(r)}).catch(e=>{if(!c.signal.aborted)fail(e.message)}).finally(()=>{if(!c.signal.aborted)load(false)});
 return ()=>c.abort();},[module,page,query,rev]);
 function open(row?:Row){generation.current++;scanController.current?.abort();edit(row?.id??"");message("");setBalance(undefined);setKey(crypto.randomUUID());setForm(Object.fromEntries(cfg.fields.map(k=>[k,String(row?.[k]??({unit:"pcs",moq:1,lead_time_days:3,min_stock:0,buy_price:0,type:"in",sold_on:new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jakarta"})} as Record<string,unknown>)[k]??"")])));}
 async function scan(code:string){
  setScanner(false);if(scanBusy)return;setScanBusy(true);message("");setUnknownCode("");
  const controller=new AbortController();scanController.current?.abort();scanController.current=controller;
  const currentGeneration=generation.current;
  try{
   const product=await accountRequest<Row>("/product-identifiers/lookup?code="+encodeURIComponent(code),{signal:controller.signal});
   if(controller.signal.aborted || currentGeneration!==generation.current)return;
   if(tx){
    setForm(current=>current?({...current,product_id:product.id,batch_id:""}):null);setBalance(Number(product.stock));
   } else if(module==="products") show(product);
  }catch(e){if(!controller.signal.aborted && currentGeneration===generation.current){
    if(e instanceof Error && e.message.startsWith("HTTP 404")){setUnknownCode(code);message(manager?"Produk belum terdaftar.":"Kode tidak ditemukan dalam penugasan Anda.");}
    else message(e instanceof Error?e.message:"Pencarian produk gagal.");
   }}
  finally{if(scanController.current===controller){scanController.current=null;setScanBusy(false)}}
 }
 async function submit(e:FormEvent){e.preventDefault();if(!form||busy)return;
 const body:Record<string,unknown>={...form};for(const k of ["category","supplier_id","qr_code","contact","reason","batch_id"])if(body[k]==="")body[k]=null;
 if(id&&module==="batches")delete body.product_id;
 delete body.sell_price;
 for(const field of ["qty","min_stock","moq","lead_time_days"])if(field in body && body[field]!=="")body[field]=Number(body[field]);
 if(tx){body.request_id=key;if(!(await confirmDialog("Catat "+form.qty+" unit untuk produk yang dipilih?")))return;}
 save(true);message("");try{const saved=await accountRequest<Row>("/"+module+(id?"/"+id:""),{method:id?"PATCH":"POST",body:JSON.stringify(body)});
 let note="Data berhasil disimpan.";
 const productId=id||saved?.id;
 if(module==="products"&&form.sell_price!==""){
  try {
   if(!productId)throw new Error();
   await accountRequest("/prices/"+productId,{method:"POST",body:JSON.stringify({sell_price:form.sell_price})});
  }catch{note="Produk tersimpan, tetapi harga jual gagal disimpan. Cek migrasi 015, lalu isi lewat Edit.";}
 }
 setForm(null);show(null);message(note);refresh(n=>n+1)}catch(e){message(e instanceof Error?e.message:"Gagal menyimpan.")}finally{save(false)}}
 return <div className="space-y-4">
 <div className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-2xl font-extrabold">{cfg.title}</h1>
  <div className="flex items-center gap-2">{module==="products"&&<button className={ghost} onClick={()=>setCounting(true)}>Stock opname</button>}{module==="products"&&<button className={ghost} disabled={scanBusy} onClick={()=>setScanner(true)}>Pindai kode</button>}<ReloadButton onClick={()=>refresh(n=>n+1)} label={`Muat ulang ${cfg.title.toLowerCase()}`} />{(manager||tx)&&<button className={primary} onClick={()=>module==="sales"?setCart(true):open()}><Icon name="add"/>Tambah</button>}</div></div>
 <Card className="toolbar flex flex-wrap items-center gap-3 py-3"><input className={ctl} aria-label="Cari" placeholder="Cari…" value={query.q??""} onChange={e=>filter("q",e.target.value)}/>
 {module==="products"&&<><input className={ctl} placeholder="Kategori" aria-label="Kategori" onChange={e=>filter("category",e.target.value)}/><select className={ctl} aria-label="Kondisi stok" onChange={e=>filter("stock_status",e.target.value)}>{["","aman","rendah","habis"].map(i=><option key={i} value={i}>{words[i]??"Semua kondisi"}</option>)}</select><Picker source={manager?"suppliers":"products"} value={query[manager?"supplier_id":"product_id"]??""} onChange={v=>filter(manager?"supplier_id":"product_id",v)}/></>}
 {module==="suppliers"&&<input type="number" min="0" className={ctl} placeholder="Maks. lead time" aria-label="Maksimum lead time" onChange={e=>filter("max_lead_days",e.target.value)}/>}
 {(tx||module==="batches")&&<><Picker source="products" value={query.product_id??""} onChange={v=>filter("product_id",v)}/>{["start","end"].map(k=><label key={k} className="flex items-center gap-2 text-sm">{k==="start"?"Dari":"Sampai"}<input className={ctl} type="date" onChange={e=>filter(k,e.target.value)}/></label>)}</>}
 {module==="stock-movements"&&<select aria-label="Jenis transaksi" className={ctl} onChange={e=>filter("type",e.target.value)}>{["","in","out","adjustment"].map(k=><option key={k} value={k}>{words[k]??"Semua jenis"}</option>)}</select>}
 {!tx&&<select aria-label="Urutkan" className={ctl} onChange={e=>filter("sort",e.target.value)}>{(module==="products"?["name","sku","stock"]:module==="suppliers"?["name","lead_time_days","moq"]:["expiry_date","batch_code","qty"]).map(k=><option key={k} value={k}>Urut {labels[k]}</option>)}</select>}
 </Card>
 {unknownCode && !form && module==="products" && manager && <button className={soft} onClick={()=>{const code=unknownCode;setUnknownCode("");open();setForm(current=>current?{...current,qr_code:code}:null)}}>Buat preview produk dengan kode ini</button>}
 {msg&&!form&&<p role="status" className="reveal rounded-xl bg-signal/20 px-4 py-3 text-sm">{msg}</p>}
 {counting&&<StockCount onClose={()=>setCounting(false)}/>}
 {cart&&<SalesCart onClose={()=>setCart(false)} onSaved={data=>{setCart(false);setReceipt(data);message("Penjualan tersimpan.");refresh(n=>n+1)}}/>}
 {receipt&&<Receipt data={receipt} onClose={()=>setReceipt(null)}/>}
 {voiding&&<VoidSale id={voiding.id} qty={Number(voiding.qty)} onClose={()=>setVoiding(null)} onDone={()=>{setVoiding(null);message("Penjualan dibatalkan. Stok sudah dikembalikan.");refresh(n=>n+1)}}/>}
 {scanner&&<Scanner onClose={()=>setScanner(false)} onScan={code=>void scan(code)}/>}
 {form&&<Modal title={(id?"Edit ":"Tambah ")+cfg.title.toLowerCase()} onClose={()=>{if(!busy){generation.current++;scanController.current?.abort();setForm(null);message("")}}}>{msg&&<p role="alert" className="mb-3 rounded-xl bg-signal/20 px-4 py-3 text-sm">{msg}</p>}<form onSubmit={submit} className="grid gap-4 md:grid-cols-2">{cfg.fields.filter(k=>!(id&&module==="batches"&&k==="product_id")).map(k=><div key={k}><label className="block text-sm font-semibold"><span className="mb-1 block">{labels[k]}</span>
 {k.endsWith("_id")?<Picker source={k==="product_id"?"products":k==="batch_id"?"batches":"suppliers"} value={form[k]} product={k==="batch_id"?form.product_id:undefined} onChange={(v,r)=>{set(k,v);if(k==="product_id"){generation.current++;scanController.current?.abort();if(tx)set("batch_id","");setBalance(Number(r?.stock??0))}}}/>:
 k==="type"?<select className={ctl+" block w-full"} value={form[k]} onChange={e=>set(k,e.target.value)}>{(manager?["in","out","adjustment"]:["in","out"]).map(t=><option key={t} value={t}>{words[t]}</option>)}</select>:
 <input className={ctl+" block w-full"} type={["sold_on","expiry_date"].includes(k)?"date":numeric.includes(k)?"number":"text"} step={k.endsWith("price")?"0.01":undefined} min={k.endsWith("price")?0:undefined} inputMode={numeric.includes(k)?"decimal":undefined} required={!["contact","qr_code","category","reason","sell_price"].includes(k)||(k==="reason"&&form.type==="adjustment")} value={form[k]} onChange={e=>set(k,e.target.value)}/>}</label></div>)}
 {module==="products" && <>
  <p className="rounded-xl bg-teal/10 px-4 py-2 text-sm md:col-span-2">Keuntungan per unit: {cell("profit",profit(form.buy_price,form.sell_price))}</p>
  <QrPreview value={(form.qr_code||form.sku||"").trim()}/>
 </>}
 {module==="products" && !id && manager && <ProductPhotoPreview onApply={values=>setForm(current=>current?{...current,...Object.fromEntries(Object.entries(values).filter(([,value])=>value.trim()))}:null)} />}
 {tx && fefo.length>0 && <p className="text-sm text-ink/60 md:col-span-2">Saran FEFO: {String(fefo[0].batch_code)} · kedaluwarsa {String(fefo[0].expiry_date)} · tersedia {String(fefo[0].qty)}. {Number(form.qty)>Number(fefo[0].qty)?"Jumlah melebihi stok batch ini. ":""}Pilih batch secara manual.</p>}
 {tx&&<button type="button" className={soft} disabled={scanBusy} onClick={()=>setScanner(true)}>Pindai produk</button>}
 {tx&&balance!==undefined&&<p className="self-end rounded-xl bg-teal/10 px-4 py-2 text-sm">Stok {balance} → <b>{balance+Number(form.qty||0)*(module==="sales"||form.type==="out"?-1:1)}</b>{module==="sales"&&" · Total "+rupiah(Number(form.qty)*Number(form.unit_price))}</p>}
 <div className="flex justify-end gap-2 md:col-span-2"><button className={ghost} type="button" disabled={busy} onClick={()=>{generation.current++;scanController.current?.abort();setForm(null)}}><Icon name="close"/>Batal</button><button className={primary+" min-w-28"} disabled={busy}>{busy?<ButtonSpinner/>:<><Icon name="save"/>Simpan</>}</button></div></form></Modal>}
 {detail&&<Modal title={"Detail "+cfg.title.toLowerCase()} onClose={()=>show(null)}>
 <dl className="grid gap-3 sm:grid-cols-2">{Object.entries(priced(detail)).filter(([k])=>k!=="id"&&(k==="product_id"||!k.endsWith("_id"))).map(([k,v])=><div key={k} className="rounded-xl bg-ink/5 px-3 py-2"><dt className="text-xs text-ink/50">{labels[k]??k}</dt><dd className="break-words font-semibold">{show_(k,v)}</dd></div>)}</dl>
 {module==="products"&&<ProductLabel id={detail.id} name={String(detail.name??"")} sku={String(detail.sku??"")} code={String(detail.qr_code||detail.sku||"")} />}
 {module==="products"&&<a className={soft+" mt-4"} href={"/?analitik="+encodeURIComponent(detail.id)}>Lihat analitik produk</a>}
 {module==="suppliers"&&<a className={soft+" mt-4"} href={"/persediaan?supplier_id="+detail.id}>Lihat produk supplier</a>}</Modal>}
 <Card>{loading?<Skeleton variant="table" />:error?<p role="alert" className="text-alert">{error}</p>:!rows.length?<p className="py-8 text-center text-ink/50">Belum ada data yang cocok.</p>:<div className="reveal overflow-auto"><table className="stack w-full whitespace-nowrap text-left text-sm"><thead className="text-xs uppercase text-ink/45"><tr>{columns.map(k=><th key={k} className="px-3 pb-3">{labels[k]}</th>)}<th className="px-3 pb-3 text-right">Aksi</th></tr></thead><tbody>{rows.slice(0,20).map(r=><tr className="border-t border-ink/10 transition-colors hover:bg-surface/80 dark:hover:bg-white/5" key={r.id}>{columns.map(k=><td key={k} data-label={labels[k]} className="px-3 py-2.5">{show_(k,priced(r)[k])}</td>)}<td data-label="Aksi" className="px-3 py-2.5"><div className="flex flex-wrap justify-end gap-2"><button className={ghost} onClick={()=>show(r)}><Icon name="view"/>Lihat</button>{manager&&!tx&&<button className={soft} onClick={()=>{show(null);open(priced(r))}}><Icon name="edit"/>Edit</button>}{module==="sales"&&manager&&<><button className={soft} onClick={()=>void openReceipt(r)}>Struk</button><button className={ghost+" text-alert"} onClick={()=>setVoiding(r)}>Batal</button></>}</div></td></tr>)}</tbody></table></div>}
 <div className="mt-4 flex items-center justify-end gap-3 text-sm"><button className={ghost} disabled={!page||loading} onClick={()=>setPage(page-1)}><Icon name="prev"/>Sebelumnya</button><span className="font-semibold">{page+1}</span><button className={ghost} disabled={loading||!!error||rows.length<=20} onClick={()=>setPage(page+1)}>Berikutnya<Icon name="next"/></button></div></Card></div>
}