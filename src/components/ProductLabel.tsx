import { useEffect, useState } from "react";

import { accountRequest } from "../lib/accounts";

export default function ProductLabel({id,name,sku,code}:{id:string;name:string;sku:string;code:string}) {
  const [image,setImage]=useState("");
  const [copies,setCopies]=useState(1);
  const [error,setError]=useState("");
  useEffect(()=>{
    const controller=new AbortController();setImage("");setError("");
    if(!code)return ()=>controller.abort();
    accountRequest<{id:string}>("/product-identifiers/lookup?code="+encodeURIComponent(code),{signal:controller.signal})
      .then(result=>{
        if(result.id!==id)throw new Error("Kode tidak cocok dengan produk ini.");
        return import("qrcode").then(module=>module.toDataURL(code,{errorCorrectionLevel:"M",margin:4,width:400}));
      })
      .then(data=>{if(!controller.signal.aborted)setImage(data);})
      .catch(e=>{if(!controller.signal.aborted)setError(e instanceof Error?e.message:"QR tidak tersedia.");});
    return ()=>controller.abort();
  },[id,code]);
  function print(){
    if(!image || !Number.isInteger(copies) || copies<1 || copies>50)return;
    const windowLabel=window.open("","_blank");if(!windowLabel){setError("Pop-up diblokir.");return;}
    windowLabel.opener=null;
    const doc=windowLabel.document;doc.title="Label produk";
    const style=doc.createElement("style");style.textContent=".label{display:inline-flex;flex-direction:column;align-items:center;width:55mm;page-break-inside:avoid;padding:3mm;font:12px sans-serif;text-align:center}.label img{width:40mm;height:40mm}";
    doc.head.append(style);
    for(let i=0;i<copies;i++){
      const label=doc.createElement("div");label.className="label";
      const img=doc.createElement("img");img.src=image;
      const text=doc.createElement("span");text.textContent=name+" · "+sku;
      label.append(img,text);doc.body.append(label);
    }
    const images=Array.from(doc.images);
    void Promise.all(images.map(img=>img.decode())).then(()=>{windowLabel.focus();windowLabel.print();}).catch(()=>setError("Gambar label gagal dimuat."));
  }
  if(!code)return <p className="text-sm">Produk belum memiliki SKU atau QR untuk label.</p>;
  return <section className="mt-4 space-y-2">
    <h3 className="font-semibold">Label QR</h3>
    {error&&<p role="alert" className="text-sm text-alert">{error}</p>}
    {image&&<><img src={image} alt={"QR untuk "+name} className="h-40 w-40 bg-white" />
      <a href={image} download={"stockpilot-qr-"+id+".png"} className="mr-3 text-sm font-semibold text-teal">Unduh PNG</a>
      <label className="text-sm">Jumlah salinan <input type="number" min="1" max="50" value={copies} onChange={e=>setCopies(Number(e.target.value))} className="w-20 rounded border border-line bg-surface p-1" /></label>
      <button type="button" onClick={print} disabled={!Number.isInteger(copies)||copies<1||copies>50} className="ml-3 text-sm font-semibold text-teal disabled:opacity-40">Cetak / Simpan PDF</button></>}
  </section>;
}
