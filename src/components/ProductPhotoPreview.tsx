import { confirmDialog } from "./ui";
import { supabase } from "../lib/supabase";
import { accountRequest } from "../lib/accounts";
import { useEffect, useState } from "react";

export default function ProductPhotoPreview({onApply}:{onApply:(fields:{name:string;category:string;unit:string})=>void}) {
  const [file,setFile]=useState<File>();
  const [available,setAvailable]=useState(false);
  const [busy,setBusy]=useState(false);
  const [match,setMatch]=useState("");
  const [extraction,setExtraction]=useState<Record<string,unknown>>();
  const [url,setUrl]=useState("");
  const [name,setName]=useState("");
  const [category,setCategory]=useState("");
  const [unit,setUnit]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  useEffect(()=>{const c=new AbortController();accountRequest<Record<string,{backend:string}>>("/smart-inventory/features",{signal:c.signal})
    .then(value=>{if(!c.signal.aborted)setAvailable(value.ai_extraction?.backend==="available");})
    .catch(()=>{if(!c.signal.aborted)setAvailable(false);});return ()=>c.abort();},[]);
  async function choose(file:File){
    setError("");
    if(!["image/png","image/jpeg"].includes(file.type) || file.size===0 || file.size>5*1024*1024){setError("Pilih PNG atau JPEG maksimal 5 MB.");return;}
    let bitmap:ImageBitmap|undefined;
    try{
      const bytes=new Uint8Array(await file.slice(0,8).arrayBuffer());
      const png=[137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
      const jpeg=bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
      if((file.type==="image/png"&&!png)||(file.type==="image/jpeg"&&!jpeg))throw new Error();
      bitmap=await createImageBitmap(file);
      if(bitmap.width>4096 || bitmap.height>4096 || bitmap.width*bitmap.height>12000000)throw new Error();
      setFile(file);setExtraction(undefined);setMatch("");setUrl(URL.createObjectURL(file));
    }catch{setError("Gambar rusak, terlalu besar, atau tidak didukung.");}
    finally{bitmap?.close();}
  }
  async function analyze(){
    if(!file || busy || !(await confirmDialog("Foto akan dikirim ke provider AI yang dikonfigurasi untuk dianalisis. Lanjutkan?")))return;
    setBusy(true);setError("");
    try{
      const session=await supabase?.auth.getSession();if(!session?.data.session)throw new Error("Sesi berakhir.");
      const base=import.meta.env.VITE_API_URL?.trim().replace(/\/$/,"");
      const response=await fetch(base+"/smart-inventory/extract-product",{method:"POST",body:file,
        signal:AbortSignal.timeout(30000),headers:{"Authorization":"Bearer "+session.data.session.access_token,
        "Content-Type":file.type,"X-Image-Consent":"yes"}});
      if(!response.ok)throw new Error(response.status===429?"Provider membatasi permintaan.":response.status===503?"Vision provider belum tersedia atau tidak mendukung gambar.":response.status===504?"Waktu analisis habis.":"Analisis foto gagal. Periksa gambar dan coba kembali.");
      const result=await response.json() as Record<string,unknown>;setExtraction(result);
      setMatch("");
      if(typeof result.barcode==="string" && result.barcode){
        try{
          const found=await accountRequest<{name:string;sku:string}>("/product-identifiers/lookup?code="+encodeURIComponent(result.barcode));
          setMatch("Kode cocok dengan produk terdaftar: "+found.name+" ("+found.sku+").");
        }catch(e){
          setMatch(e instanceof Error && e.message.startsWith("HTTP 404")?"Kode belum ditemukan pada SKU atau QR internal. Barcode retail belum aktif.":"Kecocokan kode belum dapat dipastikan.");
        }
      }
      setName(typeof result.name==="string"?result.name:"");
      setCategory(typeof result.category==="string"?result.category:"");
      setUnit(typeof result.unit==="string"?result.unit:"");
    }catch(e){setError(e instanceof Error?e.message:"Analisis foto gagal.");}
    finally{setBusy(false);}
  }
  return <section className="space-y-2 rounded-xl border border-line p-3 md:col-span-2">
    <h3 className="font-semibold">Preview foto kemasan</h3>
    <p className="text-sm text-ink/60">Foto tetap di perangkat sampai Anda memilih analisis AI dan menyetujui pengiriman ke provider.</p>
    <input type="file" accept="image/png,image/jpeg" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void choose(file);}} />
    {error&&<p role="alert">{error}</p>}{url&&<img src={url} alt="Foto kemasan untuk ditinjau" className="max-h-48 rounded object-contain" />}
    <button type="button" onClick={()=>void analyze()} disabled={!available || !file || busy} className="rounded border border-line px-3 py-2 disabled:opacity-40">{busy?"Menganalisis...":"Analisis foto dengan AI"}</button>
    {!available && <p className="text-sm">Provider vision belum dikonfigurasi. Isi informasi secara manual.</p>}
    {match && <p role="status" className="text-sm">{match}</p>}
    {extraction && <dl className="grid gap-1 text-sm">{Object.entries(extraction).map(([key,value])=><div key={key}><dt className="inline font-semibold">{key}: </dt><dd className="inline">{Array.isArray(value)?value.join(", ")||"Tidak tersedia":String(value??"Tidak tersedia")}</dd></div>)}</dl>}
    <div className="flex flex-wrap gap-2">
      <input aria-label="Nama dari kemasan" placeholder="Nama produk" value={name} onChange={e=>setName(e.target.value)} className="rounded border border-line bg-surface p-2" />
      <input aria-label="Kategori dari kemasan" placeholder="Kategori" value={category} onChange={e=>setCategory(e.target.value)} className="rounded border border-line bg-surface p-2" />
      <input aria-label="Satuan dari kemasan" placeholder="Satuan" value={unit} onChange={e=>setUnit(e.target.value)} className="rounded border border-line bg-surface p-2" />
    </div>
    <button type="button" className="text-sm font-semibold text-teal" onClick={()=>onApply({name,category,unit})}>Gunakan informasi yang diisi</button>
  </section>;
}