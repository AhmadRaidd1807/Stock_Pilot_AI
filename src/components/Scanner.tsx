import type { IScannerControls } from "@zxing/browser";
import { FormEvent, useEffect, useRef, useState } from "react";
import { Modal } from "./ui";

type Detection = { rawValue: string };
type Detector = { detect: (source: HTMLVideoElement | ImageBitmap) => Promise<Detection[]> };
type DetectorClass = { new(options: {formats:string[]}):Detector; getSupportedFormats?:()=>Promise<string[]> };

export default function Scanner({onClose,onScan}:{onClose:()=>void;onScan:(code:string)=>void}) {
  const video=useRef<HTMLVideoElement>(null);
  const [manual,setManual]=useState("");
  const [message,setMessage]=useState("Masukkan kode, gunakan pemindai USB, atau aktifkan kamera.");
  const [active,setActive]=useState(false);
  const [facing,setFacing]=useState<"environment"|"user">("environment");
  const locked=useRef(false);
  const mounted=useRef(true);
  const [choices,setChoices]=useState<string[]>([]);
  useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false;};},[]);
  const deliver=(value:string)=>{
    const code=value.trim();
    if(!code || code.length>240 || /[\x00-\x1f\x7f]/.test(code)) {setMessage("Kode tidak valid.");return;}
    if(locked.current) return;
    locked.current=true;
    onScan(code);
  };
  useEffect(()=>{
    if(!active) return;
    const Detector=(globalThis as typeof globalThis & {BarcodeDetector?:DetectorClass}).BarcodeDetector;
    if(!navigator.mediaDevices?.getUserMedia) {
      setMessage("Kamera tidak tersedia. Gunakan input manual atau pemindai USB.");
      setActive(false);return;
    }
    let stopped=false,stream:MediaStream|undefined,timer:number|undefined,controls:IScannerControls|undefined;
    const run=async()=>{
      try {
        const required=["qr_code","ean_13","ean_8","upc_a","upc_e","code_128"];
        const supported=await Detector?.getSupportedFormats?.();
        const native=!!Detector && !!supported && required.every(format=>supported.includes(format));
        const detector=native?new Detector({formats:required}):null;
        stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing}},audio:false});
        if(stopped) {stream.getTracks().forEach(track=>track.stop());return;}
        if(!video.current) {stream.getTracks().forEach(track=>track.stop());return;}
        video.current.srcObject=stream;
        await video.current.play();
        if(!detector) {
          const {BrowserMultiFormatReader}=await import("@zxing/browser");
          if(stopped)return;
          const reader=new BrowserMultiFormatReader();
          controls=await reader.decodeFromStream(stream,video.current,(result)=>{
            if(!stopped && result) deliver(result.getText());
          });
          if(stopped) controls.stop();
          return;
        }
        const scan=async()=>{
          if(stopped || !video.current || locked.current) return;
          try {
            const results=await detector.detect(video.current);
            if(!stopped && results[0]?.rawValue) {deliver(results[0].rawValue);return;}
          } catch { /* retry on next frame */ }
          timer=window.setTimeout(scan,400);
        };
        void scan();
      } catch(e) {
        stream?.getTracks().forEach(track=>track.stop());
        if(!stopped) setMessage(e instanceof DOMException && e.name==="NotAllowedError"?"Izin kamera ditolak. Gunakan input manual.":"Kamera atau format pemindaian tidak tersedia. Gunakan input manual.");
      }
    };
    void run();
    return ()=>{stopped=true;if(timer)window.clearTimeout(timer);controls?.stop();stream?.getTracks().forEach(track=>track.stop());};
  },[active,facing]);
  async function decodeImage(file:File){
    setChoices([]);
    if(file.size===0 || file.size>5*1024*1024 || !["image/png","image/jpeg"].includes(file.type)){
      setMessage("Pilih gambar PNG atau JPEG maksimal 5 MB.");return;
    }
    let bitmap:ImageBitmap|undefined;
    try{
      const bytes=new Uint8Array(await file.slice(0,12).arrayBuffer());
      const png=bytes.length>=8 && [137,80,78,71,13,10,26,10].every((v,i)=>bytes[i]===v);
      const jpeg=bytes.length>=3 && bytes[0]===255 && bytes[1]===216 && bytes[2]===255;
      if((file.type==="image/png"&&!png)||(file.type==="image/jpeg"&&!jpeg)) throw new Error("FORMAT");
      bitmap=await createImageBitmap(file);
      if(bitmap.width>4096 || bitmap.height>4096 || bitmap.width*bitmap.height>12000000) throw new Error("SIZE");
      const Detector=(globalThis as typeof globalThis & {BarcodeDetector?:DetectorClass}).BarcodeDetector;
      let results:string[]=[];
      if(Detector){try{results=(await new Detector({formats:["qr_code","ean_13","ean_8","upc_a","upc_e","code_128"]}).detect(bitmap)).map(x=>x.rawValue);}catch{/* fallback */}}
      if(!results.length){
        const canvas=document.createElement("canvas");canvas.width=bitmap.width;canvas.height=bitmap.height;
        const context=canvas.getContext("2d");if(!context)throw new Error("IMAGE");
        context.drawImage(bitmap,0,0);
        try{const {BrowserMultiFormatReader}=await import("@zxing/browser");results=[new BrowserMultiFormatReader().decodeFromCanvas(canvas).getText()];}catch{/* no code */}
      }
      if(!mounted.current)return;
      results=Array.from(new Set(results.filter(Boolean)));
      if(results.length===1)deliver(results[0]);
      else if(results.length>1){setChoices(results);setMessage("Gambar memiliki beberapa kode. Pilih salah satu.");}
      else setMessage("Kode tidak ditemukan pada gambar. Coba gambar lain atau input manual.");
    }catch{
      if(mounted.current)setMessage("Gambar rusak, terlalu besar, atau tidak didukung.");
    }finally{bitmap?.close();}
  }
  function submit(e:FormEvent){e.preventDefault();deliver(manual);}
  return <Modal title="Pindai kode produk" onClose={onClose}>
    <div className="space-y-3">
      <p className="text-sm text-ink/60">{message}</p>
      {active && <video ref={video} playsInline muted className="max-h-72 w-full rounded-xl bg-black object-contain" />}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="rounded-lg border border-line px-3 py-2" onClick={()=>setActive(!active)}>{active?"Matikan kamera":"Aktifkan kamera"}</button>
        {active && <button type="button" className="rounded-lg border border-line px-3 py-2" onClick={()=>setFacing(facing==="environment"?"user":"environment")}>Ganti kamera</button>}
      </div>
      <label className="block text-sm">Upload gambar PNG/JPEG<input type="file" accept="image/png,image/jpeg" className="block w-full" onChange={e=>{const file=e.target.files?.[0];e.target.value="";if(file)void decodeImage(file);}} /></label>
      {choices.map((code,index)=><button type="button" key={index} onClick={()=>deliver(code)} className="block max-w-full break-all rounded border border-line px-3 py-2">{code}</button>)}
      <form onSubmit={submit} className="flex gap-2">
        <label className="sr-only" htmlFor="scan-code">Kode produk</label>
        <input id="scan-code" autoFocus maxLength={240} value={manual} onChange={e=>setManual(e.target.value)} className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2" placeholder="Kode QR, SKU, atau barcode terdaftar" />
        <button className="rounded-lg bg-teal px-4 py-2 text-white">Cari</button>
      </form>
    </div>
  </Modal>;
}
