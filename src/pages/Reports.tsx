import { FormEvent, useEffect, useMemo, useState } from "react";
import { Badge, Card, CardTitle, Modal } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { rupiah } from "../lib/format";
import { analyticsReason, customReportRange, jakartaDate, loadReportPages, periodRange, reportFieldLabel, reportPrint, reportResources, type ReportPage, type ReportRow } from "../lib/reporting";

type Preset = { id:string; name:string; type:string; period:string; note:string };
type Product = ReportRow & { sku?:string; name?:string; category?:string|null; supplier_id?:string|null; unit?:string; stock?:number; min_stock?:number };
type AnalyticsItem = { product_id:string; sku:string; name:string; unit:string; inventory:{stock:number;min_stock:number};
  expiry:{expired_qty:number;within_7_qty:number;within_14_qty:number;within_30_qty:number;current_cost_value_at_risk?:string|null};
  risk:{category:string;score:number|null}; forecast:{daily:string|null;total:string|null;horizon_days:number};
  quality_details:{recording_coverage:string;forecast_reason:string;recommendation_reason:string};
  procurement?:{recommended_quantity:number|null;ordered_remaining:number} };
type AnalyticsPage = {items:AnalyticsItem[];has_more:boolean;total_products:number};
type LeadTime = {count:number;average_days:string|null;median_days:string|null};
type SupplierObservation = { supplier_id:string|null; orders:number; observed_lead_time:{
  first:LeadTime;complete:LeadTime;partially_received_orders:number;incomplete_timestamps:number} };
type ProcurementReport = {created_from:string;created_through:string;suppliers:SupplierObservation[];products:{product_id:string;draft_qty:number;approved_unordered_qty:number;ordered_remaining_qty:number;received_qty:number}[]};

const STORAGE="stockpilot.report-presets";
const INVENTORY="Persediaan"; const REVENUE="Pendapatan tercatat";
const EXPIRY="Kedaluwarsa"; const RISK="Risiko persediaan"; const FORECAST="Perkiraan penjualan";
const RECOMMEND="Rekomendasi pengadaan"; const PROCUREMENT="Pengadaan"; const SUPPLIERS="Pemasok";
const TYPES=["Ringkasan penjualan",INVENTORY,REVENUE,"Stok rendah","Pergerakan stok","Nilai persediaan",EXPIRY,RISK,FORECAST,RECOMMEND,PROCUREMENT,SUPPLIERS];
const MANAGER_TYPES=new Set(["Nilai persediaan",REVENUE,RECOMMEND,PROCUREMENT]);
const RISK_LABELS:Record<string,string>={critical:"Kritis",high:"Tinggi",medium:"Sedang",low:"Rendah",unknown:"Belum diketahui"};
const ANALYTICS_TYPES=new Set([EXPIRY,RISK,FORECAST,RECOMMEND]);
const PERIODS=[{value:"7",label:"7 hari"},{value:"14",label:"14 hari"},{value:"30",label:"30 hari"},{value:"60",label:"60 hari"},{value:"90",label:"90 hari"},{value:"all",label:"Semua"},{value:"custom",label:"Tanggal khusus"}];

function loadPresets():Preset[] {
  try { const raw=localStorage.getItem(STORAGE); if(raw) return JSON.parse(raw) as Preset[]; } catch { /* use default */ }
  return [{id:"p1",name:"Stok kritis mingguan",type:"Stok rendah",period:"7",note:"Pantau produk yang perlu di-restock."}];
}
function savePresets(items:Preset[]) { try {localStorage.setItem(STORAGE,JSON.stringify(items));} catch { /* unavailable */ } }
function money(value:unknown):number|null {
  if ((typeof value!=="number" && typeof value!=="string") || (typeof value==="string" && !value.trim())) return null;
  const number=Number(value); return Number.isFinite(number) && number>=0 ? number : null;
}
function reportCell(key:string,value:unknown):string {
  if(value===null || value===undefined) return "Tidak tersedia";
  return key.includes("harga") || key==="total" || key.startsWith("nilai") ? rupiah(Number(value)) : String(value);
}
async function saveExcel(name:string,title:string,context:string,rows:Record<string,unknown>[]) {
  const XLSX=await import("xlsx-js-style");
  const fields=Object.keys(rows[0]??{});
  if(!fields.length) throw new Error("Tidak ada kolom untuk diekspor.");
  const currencyFields=new Set(["harga","total","harga_beli","nilai","nilai_terancam_estimasi"]);
  const numericFields=new Set(["stok","minimum","qty","draft","disetujui_belum_dipesan","sisa_dipesan","diterima","kedaluwarsa","dalam_7_hari","hari_8_14","hari_15_30","skor","periode_hari","rekomendasi"]);
  const cleanCell=(key:string,value:unknown):string|number|boolean=>{
    if(value===null || value===undefined) return "";
    if(typeof value==="number" || typeof value==="boolean") return value;
    if(typeof value==="string" && (currencyFields.has(key)||numericFields.has(key)) && /^-?\d+(?:\.\d+)?$/.test(value.trim())) return Number(value);
    return typeof value==="string" ? value : String(value);
  };
  const created=new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"long",timeStyle:"short"}).format(new Date());
  const values: (string|number|boolean)[][]=[
    [title],
    [`Filter/periode: ${context}`],
    [`Dibuat ${created} · ${rows.length.toLocaleString("id-ID")} baris`],
    ["No.",...fields.map(reportFieldLabel)],
    ...rows.map((row,index)=>[index+1,...fields.map(key=>cleanCell(key,row[key]))]),
  ];
  const sheet=XLSX.utils.aoa_to_sheet(values);
  const lastColumn=XLSX.utils.encode_col(fields.length);
  const lastRow=rows.length+4;
  sheet["!merges"]=[
    {s:{r:0,c:0},e:{r:0,c:fields.length}},
    {s:{r:1,c:0},e:{r:1,c:fields.length}},
    {s:{r:2,c:0},e:{r:2,c:fields.length}},
  ];
  sheet["!rows"]=[{hpt:32},{hpt:26},{hpt:22},{hpt:30},...rows.map(()=>({hpt:22}))];
  sheet["!cols"]=[{wch:7},...fields.map(key=>{
    const sample=Math.max(reportFieldLabel(key).length,...rows.slice(0,120).map(row=>String(row[key]??"").length));
    return {wch:Math.max(13,Math.min(36,sample+2))};
  })];
  sheet["!autofilter"]={ref:`A4:${lastColumn}${lastRow}`};
  const titleStyle={font:{name:"Aptos Display",sz:17,bold:true,color:{rgb:"FFFFFF"}},fill:{patternType:"solid" as const,fgColor:{rgb:"28654F"}},alignment:{vertical:"center" as const}};
  const metaStyle={font:{name:"Aptos",sz:10,color:{rgb:"4E6257"}},fill:{patternType:"solid" as const,fgColor:{rgb:"F1F6F2"}},alignment:{vertical:"center" as const,wrapText:true}};
  for(let column=0;column<=fields.length;column++) {
    const header=sheet[XLSX.utils.encode_cell({r:3,c:column})];
    if(header) header.s={font:{name:"Aptos",sz:10,bold:true,color:{rgb:"FFFFFF"}},fill:{patternType:"solid",fgColor:{rgb:"28654F"}},alignment:{vertical:"center",horizontal:column===0?"center":"left",wrapText:true},border:{bottom:{style:"medium",color:{rgb:"1F4E3D"}}}};
  }
  sheet["A1"].s=titleStyle; sheet["A2"].s=metaStyle; sheet["A3"].s=metaStyle;
  for(let rowIndex=4;rowIndex<values.length;rowIndex++) {
    for(let column=0;column<=fields.length;column++) {
      const cell=sheet[XLSX.utils.encode_cell({r:rowIndex,c:column})];
      if(!cell) continue;
      const key=column===0?"row_number":fields[column-1];
      const currency=currencyFields.has(key);
      cell.s={font:{name:"Aptos",sz:10,color:{rgb:"26362D"}},fill:{patternType:"solid",fgColor:{rgb:rowIndex%2===0?"F3F7F4":"FFFFFF"}},alignment:{vertical:"center",horizontal:currency||typeof cell.v==="number"?"right":"left",wrapText:true},border:{bottom:{style:"thin",color:{rgb:"DCE6DF"}}}};
      if(typeof cell.v==="number") cell.z=currency?'"Rp" #,##0.00;[Red]-"Rp" #,##0.00':"#,##0.##";
    }
  }
  const workbook=XLSX.utils.book_new();
  workbook.Props={Title:title,Subject:context,Author:"StockPilot",CreatedDate:new Date()};
  const sheetName=title.replace(/[\\/?*\[\]:]/g," ").trim().slice(0,31)||"Laporan";
  XLSX.utils.book_append_sheet(workbook,sheet,sheetName);
  XLSX.writeFile(workbook,name,{bookType:"xlsx",compression:true});
}
async function loadAnalytics(signal:AbortSignal, params:URLSearchParams):Promise<AnalyticsItem[]> {
  const items:AnalyticsItem[]=[]; const ids=new Set<string>(); let total:number|undefined;
  for(let offset=0;offset<250;offset+=50) {
    signal.throwIfAborted();
    const query=new URLSearchParams(params);
    query.set("limit","50"); query.set("offset",String(offset));
    const page=await accountRequest<AnalyticsPage>("/analytics/products?"+query,{signal});
    signal.throwIfAborted();
    if(!Array.isArray(page.items) || !Number.isInteger(page.total_products) || page.total_products<offset) throw new Error("Halaman analitik tidak valid.");
    if(page.total_products>250) throw new Error("Hasil melebihi 250 produk. Tambahkan filter untuk mendapat ekspor lengkap.");
    if(total!==undefined && total!==page.total_products) throw new Error("Jumlah produk berubah. Muat ulang laporan.");
    total=page.total_products;
    if(page.items.length!==Math.min(50,total-offset) || page.has_more!==(offset+50<total)) throw new Error("Halaman analitik tidak lengkap.");
    for(const row of page.items) {
      if(!row.product_id || ids.has(row.product_id)) throw new Error("Produk analitik duplikat. Muat ulang laporan.");
      ids.add(row.product_id); items.push(row);
    }
    if(!page.has_more) return items;
  }
  throw new Error("Laporan analitik belum tersedia untuk katalog yang melebihi 250 produk.");
}

export default function Reports() {
  const {user}=useAuth(); const showCost=user?.role==="Owner" || user?.role==="Admin";
  const types=TYPES.filter(item=>showCost || !MANAGER_TYPES.has(item));
  const accessKey=user?`${user.id}:${user.role}`:"";
  const [type,setType]=useState(TYPES[0]); const [period,setPeriod]=useState("30");
  const initialRange=periodRange("30",new Date(Date.now()-86400000));
  const [customStart,setCustomStart]=useState(initialRange.start ?? ""); const [customEnd,setCustomEnd]=useState(initialRange.end ?? "");
  const [customApplied,setCustomApplied]=useState({start:initialRange.start ?? "",end:initialRange.end ?? ""});
  const [rangeError,setRangeError]=useState("");
  const periodKey=period==="custom"?`${period}:${customApplied.start}:${customApplied.end}`:period;
  const [products,setProducts]=useState<Product[]>([]); const [sales,setSales]=useState<ReportRow[]>([]);
  const [movements,setMovements]=useState<ReportRow[]>([]); const [suppliers,setSuppliers]=useState<ReportRow[]>([]);
  const [analytics,setAnalytics]=useState<AnalyticsItem[]>([]); const [procurement,setProcurement]=useState<ProcurementReport>();
  const [search,setSearch]=useState(""); const [category,setCategory]=useState(""); const [supplier,setSupplier]=useState("");
  const [stockStatus,setStockStatus]=useState(""); const [sort,setSort]=useState("name"); const [page,setPage]=useState(0);
  const [attempt,setAttempt]=useState(0); const [loading,setLoading]=useState(true); const [loadedFor,setLoadedFor]=useState("");
  const [error,setError]=useState(""); const [extraLoading,setExtraLoading]=useState(false); const [extraError,setExtraError]=useState("");
  const [extraFor,setExtraFor]=useState(""); const [printError,setPrintError]=useState(""); const [exporting,setExporting]=useState(false);
  const [presets,setPresets]=useState<Preset[]>(loadPresets); const [form,setForm]=useState<Preset|null>(null);
  useEffect(()=>{savePresets(presets);},[presets]);
  useEffect(()=>{ if(!showCost && MANAGER_TYPES.has(type)) setType(TYPES[0]); setForm(null); },[accessKey,showCost,type]);
  useEffect(()=>{setPage(0);},[search,category,supplier,stockStatus,sort,type,periodKey,accessKey]);

  const analytic=ANALYTICS_TYPES.has(type);
  const filterKey=analytic?JSON.stringify([search.trim(),category,supplier,stockStatus]):"";
  const requestKey=JSON.stringify([accessKey,periodKey,type,attempt]);
  const extraKey=JSON.stringify([requestKey,filterKey]);
  const hasProcurement=showCost && (type===PROCUREMENT || type===SUPPLIERS);
  const range=period==="custom"?customApplied:periodRange(period);

  useEffect(()=>{
    const c=new AbortController();
    setLoading(true); setError(""); setPrintError(""); setLoadedFor("");
    setProducts([]); setSales([]); setMovements([]); setSuppliers([]);
    if(!accessKey || (!showCost && MANAGER_TYPES.has(type))) return ()=>c.abort();
    const getAll=(resource:string)=>loadReportPages(async (offset,limit)=>{
      const query=new URLSearchParams({offset:String(offset),limit:String(limit)});
      if (["sales","stock-movements"].includes(resource) && range.start && range.end) {
        query.set("start",range.start); query.set("end",range.end);
      }
      query.set("financial",String(type==="Nilai persediaan" || (showCost && resource==="sales")));
      return accountRequest<ReportPage>("/analytics/report-data/"+resource+"?"+query,{signal:c.signal});
    },c.signal);
    Promise.all(reportResources(type,analytic).map(async resource=>[resource,await getAll(resource)] as const))
      .then(entries=>{
        if(c.signal.aborted) return;
        const rows=Object.fromEntries(entries);
        setProducts((rows.products ?? []) as Product[]); setSales(rows.sales ?? []);
        setMovements(rows["stock-movements"] ?? []); setSuppliers(rows.suppliers ?? []);
        setLoadedFor(requestKey); setLoading(false);
      })
      .catch((e:unknown)=>{
        if(c.signal.aborted) return;
        setError(e instanceof Error?e.message:"Gagal memuat laporan."); setLoading(false); c.abort();
      });
    return ()=>c.abort();
  },[requestKey]);

  useEffect(()=>{
    const c=new AbortController();
    setAnalytics([]); setProcurement(undefined); setExtraError(""); setExtraFor(""); setExtraLoading(false);
    if(!accessKey || (!analytic && !hasProcurement) || (!showCost && MANAGER_TYPES.has(type))) return ()=>c.abort();
    if(analytic && period==="custom" && customApplied.end>=jakartaDate(new Date())) {
      setExtraError("Analitik produk memakai hari Jakarta yang sudah selesai. Pilih tanggal akhir sebelum hari ini.");
      return ()=>c.abort();
    }
    setExtraLoading(true);
    const timer=window.setTimeout(()=>{
      const params=new URLSearchParams({days:period==="all" || period==="custom"?"90":period});
      if(period==="custom"){params.set("start",customApplied.start);params.set("end",customApplied.end);}
      if(analytic){
        const [q,cat,selectedSupplier,status]=JSON.parse(filterKey) as string[];
        for(const [name,value] of [["q",q],["category",cat],["supplier_id",selectedSupplier],["stock_status",status]]) {
          if(value) params.set(name,value);
        }
      }
      const work=analytic
        ? loadAnalytics(c.signal,params).then(data=>{if(!c.signal.aborted)setAnalytics(data);})
        : accountRequest<ProcurementReport>("/analytics/procurement?"+params,{signal:c.signal}).then(data=>{if(!c.signal.aborted)setProcurement(data);});
      work.then(()=>{if(!c.signal.aborted)setExtraFor(extraKey);})
        .catch((e:unknown)=>{if(!c.signal.aborted)setExtraError(e instanceof Error?e.message:"Gagal memuat analitik.");})
        .finally(()=>{if(!c.signal.aborted)setExtraLoading(false);});
    },analytic?250:0);
    return ()=>{window.clearTimeout(timer);c.abort();};
  },[extraKey]);

  const productMap=useMemo(()=>new Map(products.map(p=>[p.id,p])),[products]);
  const categories=useMemo(()=>Array.from(new Set(products.map(p=>p.category).filter((x):x is string=>!!x))).sort(),[products]);
  const isFiltered=!!(search.trim() || category || supplier || stockStatus);
  function matchesProduct(p:Product|undefined):boolean {
    if(!p) return !isFiltered;
    const text=search.trim().toLocaleLowerCase("id-ID");
    if(text && !`${p.name??""} ${p.sku??""}`.toLocaleLowerCase("id-ID").includes(text)) return false;
    if(category && p.category!==category) return false;
    if(supplier && p.supplier_id!==supplier) return false;
    const stock=Number(p.stock); const min=Number(p.min_stock);
    const status=stock===0?"habis":stock<=min?"rendah":"aman";
    return !stockStatus || status===stockStatus;
  }
  const filteredProducts=products.filter(matchesProduct);
  const filteredSales=sales.filter(row=>matchesProduct(productMap.get(String(row.product_id))));
  const filteredMoves=movements.filter(row=>matchesProduct(productMap.get(String(row.product_id))));
  const lowStock=filteredProducts.filter(p=>Number(p.stock)===0 || Number(p.stock)<=Number(p.min_stock));
  const priceMissing=filteredSales.some(s=>money(s.unit_price)===null);
  const totalSales=priceMissing?null:filteredSales.reduce((total,s)=>total+Number(s.qty??0)*(money(s.unit_price)??0),0);
  const valueMissing=filteredProducts.some(p=>money(p.buy_price)===null);
  const inventoryValue=valueMissing?null:filteredProducts.reduce((total,p)=>total+Number(p.stock??0)*(money(p.buy_price)??0),0);

  const reportRows:Record<string,unknown>[]=useMemo(()=>{
    if(type===SUPPLIERS) {
      const referenced=new Set(filteredProducts.map(p=>p.supplier_id).filter(Boolean));
      const observed=new Map(procurement?.suppliers.map(row=>[row.supplier_id,row.observed_lead_time]));
      return suppliers.filter(s=>!isFiltered || referenced.has(String(s.id))).map(s=>{
        const obs=observed.get(String(s.id));
        return {nama:s.name,kontak:s.contact,lead_time_konfigurasi_hari:s.lead_time_days,moq:s.moq,
          ...(showCost?{rata_rata_penerimaan_pertama_hari:obs?.first.average_days ?? null,
            median_penerimaan_pertama_hari:obs?.first.median_days ?? null,sampel_penerimaan_pertama:obs?.first.count ?? 0,
            rata_rata_penerimaan_lengkap_hari:obs?.complete.average_days ?? null,
            median_penerimaan_lengkap_hari:obs?.complete.median_days ?? null,sampel_penerimaan_lengkap:obs?.complete.count ?? 0,
            po_diterima_sebagian:obs?.partially_received_orders ?? 0,waktu_penerimaan_tidak_valid:obs?.incomplete_timestamps ?? 0}: {})};
      });
    }
    if(type===PROCUREMENT && showCost) return (procurement?.products??[]).filter(x=>matchesProduct(productMap.get(x.product_id))).map(x=>{
      const p=productMap.get(x.product_id); return {produk:p?.name??x.product_id,sku:p?.sku??"",draft:x.draft_qty,disetujui_belum_dipesan:x.approved_unordered_qty,sisa_dipesan:x.ordered_remaining_qty,diterima:x.received_qty};
    });
    if(ANALYTICS_TYPES.has(type)) return analytics.filter(item=>type!==EXPIRY || item.expiry.expired_qty+item.expiry.within_7_qty+item.expiry.within_14_qty+item.expiry.within_30_qty>0).map(item=>{
      if(type===EXPIRY) return {nama:item.name,sku:item.sku,satuan:item.unit,kedaluwarsa:item.expiry.expired_qty,dalam_7_hari:item.expiry.within_7_qty,hari_8_14:item.expiry.within_14_qty,hari_15_30:item.expiry.within_30_qty,...(showCost?{nilai_terancam_estimasi:money(item.expiry.current_cost_value_at_risk)}:{})};
      if(type===RISK) return {nama:item.name,sku:item.sku,stok:item.inventory.stock,minimum:item.inventory.min_stock,risiko_prediktif:RISK_LABELS[item.risk.category]??"Belum diketahui",skor:item.risk.score,cakupan:item.quality_details.recording_coverage==="verified_history"?"Terverifikasi":"Belum terverifikasi"};
      if(type===FORECAST) return {nama:item.name,sku:item.sku,satuan:item.unit,periode_hari:item.forecast.horizon_days,perkiraan_harian:item.forecast.daily,perkiraan_total:item.forecast.total,alasan:analyticsReason(item.quality_details.forecast_reason)};
      return {nama:item.name,sku:item.sku,satuan:item.unit,sisa_dipesan:item.procurement?.ordered_remaining,rekomendasi:item.procurement?.recommended_quantity,alasan:analyticsReason(item.quality_details.recommendation_reason)};
    });
    if(type===INVENTORY) return filteredProducts.map(p=>({nama:p.name,sku:p.sku,kategori:p.category,satuan:p.unit,stok:p.stock,minimum:p.min_stock,status:Number(p.stock)===0?"Habis":Number(p.stock)<=Number(p.min_stock)?"Rendah":"Aman"}));
    if(type==="Stok rendah") return lowStock.map(p=>({nama:p.name,sku:p.sku,satuan:p.unit,stok:p.stock,minimum:p.min_stock,status:Number(p.stock)<=0?"Habis":"Rendah"}));
    if(type==="Pergerakan stok") return filteredMoves.map(m=>{const p=productMap.get(String(m.product_id));return {tanggal:typeof m.created_at === "string" && !Number.isNaN(new Date(m.created_at).getTime()) ? jakartaDate(new Date(m.created_at)) : "Tidak tersedia",produk:p?.name??m.product_id,sku:p?.sku,satuan:p?.unit,jenis:m.type,qty:m.qty,alasan:m.reason??""};});
    if(type==="Nilai persediaan" && showCost) return filteredProducts.map(p=>({nama:p.name,sku:p.sku,satuan:p.unit,stok:p.stock,harga_beli:money(p.buy_price),nilai:money(p.buy_price)===null?null:Number(p.stock??0)*(money(p.buy_price)??0)}));
    return filteredSales.map(s=>{const p=productMap.get(String(s.product_id));const price=money(s.unit_price);const qty=Number(s.qty??0);
      return showCost?{tanggal:s.sold_on,produk:p?.name??s.product_id,sku:p?.sku,satuan:p?.unit,qty,harga:price,total:price===null?null:qty*price}:{tanggal:s.sold_on,produk:p?.name??s.product_id,sku:p?.sku,satuan:p?.unit,qty};});
  },[type,analytics,procurement,suppliers,products,sales,movements,search,category,supplier,stockStatus,showCost]);
  const sortedRows=[...reportRows].sort((a,b)=>{
    const key=sort==="date"?"tanggal":sort==="sku"?"sku":"nama";
    return String(a[key]??a.produk??"").localeCompare(String(b[key]??b.produk??""),"id-ID");
  });
  const needsExtra=analytic || hasProcurement;
  const ready=!!accessKey && !loading && loadedFor===requestKey && !error && (!needsExtra || extraFor===extraKey && !extraLoading)
    && (showCost || !MANAGER_TYPES.has(type));
  const pageSize=25; const shown=ready?sortedRows.slice(page*pageSize,(page+1)*pageSize):[];
  const displayedRange=analytic && period!=="custom"?periodRange(period==="all"?"90":period,new Date(Date.now()-86400000)):range;
  const periodLabel=hasProcurement && procurement ? procurement.created_from+" s.d. "+procurement.created_through
    : analytic || ["Ringkasan penjualan",REVENUE,"Pergerakan stok"].includes(type)
      ? displayedRange.start?displayedRange.start+" s.d. "+displayedRange.end:"Semua tanggal tercatat"
      : "Kondisi saat dibaca";
  const filterLabel=[search.trim(),category,suppliers.find(s=>s.id===supplier)?.name,stockStatus].filter(Boolean).join(" / ") || "Semua";
  const exportContext=sortedRows.length+" baris | "+periodLabel+" | Filter: "+filterLabel;
  function submitPreset(e:FormEvent) {e.preventDefault();if(!form)return;setPresets(prev=>{const i=prev.findIndex(p=>p.id===form.id);if(i>=0){const next=[...prev];next[i]=form;return next;}return [form,...prev];});setForm(null);}
  async function exportExcel() {
    if(!ready || !sortedRows.length || exporting) return;
    setExporting(true); setPrintError("");
    try {
      const slug=type.normalize("NFKD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
      await saveExcel(`stockpilot-laporan-${slug}-${jakartaDate(new Date())}.xlsx`,type,exportContext,sortedRows);
    } catch (error) {
      setPrintError(error instanceof Error?`File Excel gagal dibuat: ${error.message}`:"File Excel gagal dibuat.");
    } finally { setExporting(false); }
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h1 className="text-2xl font-extrabold">Laporan</h1><p className="text-sm text-ink/60">Filter dan ekspor data yang terbaca dalam batas aman.</p></div>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={!ready || !sortedRows.length || exporting} onClick={()=>void exportExcel()} className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold transition hover:border-teal hover:text-teal disabled:opacity-40"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 3h10l4 4v14H5zM15 3v5h5M8 12h8M8 16h8"/><path d="M8 9h.01"/></svg>{exporting?"Menyiapkan Excel…":"Unduh Excel"}</button>
      <button type="button" disabled={!ready || !sortedRows.length || sortedRows.length>250}
        onClick={()=>{if(ready && sortedRows.length && sortedRows.length<=250) setPrintError(reportPrint(type,exportContext,sortedRows,reportCell)?"":"Jendela cetak diblokir. Izinkan pop-up untuk menyimpan PDF.");}}
        className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold transition hover:border-teal hover:text-teal disabled:opacity-40"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7zM17 11h.01"/></svg>Cetak / PDF</button>
      <button onClick={()=>setForm({id:crypto.randomUUID(),name:"",type,period:period==="custom"?"30":period,note:""})} className="rounded-full bg-teal px-4 py-2 text-sm font-semibold text-white">+ Tambah laporan</button></div></div>
    <Card className="toolbar flex flex-wrap items-end gap-3">
      <label className="text-sm font-semibold">Jenis laporan<select value={type} onChange={e=>setType(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2">{types.map(t=><option key={t}>{t}</option>)}</select></label>
      <label className="text-sm font-semibold">Periode<select value={period} onChange={e=>{setRangeError("");setPeriod(e.target.value);}} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2">{PERIODS.map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label>
      {period==="custom" && <div className="flex flex-wrap items-end gap-2"><label className="text-sm font-semibold">Dari<input type="date" value={customStart} onChange={e=>setCustomStart(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2" /></label><label className="text-sm font-semibold">Sampai<input type="date" value={customEnd} onChange={e=>setCustomEnd(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2" /></label><button type="button" onClick={()=>{try{setCustomApplied(customReportRange(customStart,customEnd));setRangeError("");}catch{setRangeError("Tanggal awal dan akhir harus valid dan berurutan.");}}} className="rounded-xl border border-line px-3 py-2 text-sm">Terapkan</button>{rangeError && <span role="alert" className="text-sm text-alert">{rangeError}</span>}</div>}
      <label className="text-sm font-semibold">Cari produk<input value={search} onChange={e=>setSearch(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2" maxLength={200} placeholder="Nama atau SKU" /></label>
      <label className="text-sm font-semibold">Kategori{analytic?<input value={category} onChange={e=>setCategory(e.target.value)} placeholder="Nama kategori persis" maxLength={240} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2" />:<select value={category} onChange={e=>setCategory(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2"><option value="">Semua</option>{categories.map(x=><option key={x}>{x}</option>)}</select>}</label>
      <label className="text-sm font-semibold">Pemasok<select value={supplier} onChange={e=>setSupplier(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2"><option value="">Semua</option>{suppliers.map(x=><option key={String(x.id)} value={String(x.id)}>{String(x.name??"-")}</option>)}</select></label>
      <label className="text-sm font-semibold">Status stok saat ini<select value={stockStatus} onChange={e=>setStockStatus(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2"><option value="">Semua</option><option value="habis">Habis</option><option value="rendah">Rendah</option><option value="aman">Aman</option></select></label>
      <label className="text-sm font-semibold">Urutkan<select value={sort} onChange={e=>setSort(e.target.value)} className="mt-1 block rounded-xl border border-line bg-surface px-3 py-2"><option value="name">Nama</option><option value="sku">SKU</option><option value="date">Tanggal</option></select></label>
    </Card>
    <p className="text-xs text-ink/60">CSV: maksimal 2.000 baris per sumber dan 250 produk analitik. Cetak atau simpan PDF lewat browser: maksimal 250 hasil filter. Pembacaan beberapa halaman bukan snapshot tunggal.</p>
    {ready && <p className="text-sm text-ink/65">{exportContext}</p>}
    {ready && (type==="Ringkasan penjualan" || type===REVENUE) && <Card>{filteredSales.length} transaksi{showCost && (totalSales===null?" | Nilai tidak tersedia":" | "+rupiah(totalSales))}</Card>}
    {ready && type==="Nilai persediaan" && <Card>Nilai persediaan saat ini: {inventoryValue===null?"Tidak tersedia":rupiah(inventoryValue)}</Card>}
    {ready && ["Ringkasan penjualan",REVENUE,"Pergerakan stok"].includes(type) &&
      (!range.end || range.end===jakartaDate(new Date())) && <p className="text-sm text-ink/60">Hari Jakarta saat ini masih berjalan.</p>}
    {analytic && <p className="text-sm text-ink/60">Periode penjualan memakai hari Jakarta yang sudah selesai. Stok, expiry, dan sisa pesanan memakai kondisi saat dibaca.</p>}
    {hasProcurement && <p className="text-sm text-ink/60">Periode memilih tanggal pembuatan PO. Lead time dihitung sejak PO ditandai dipesan hingga penerimaan dicatat. Konfigurasi pemasok ditampilkan terpisah.</p>}
    {(error || (needsExtra && extraError)) && <p role="alert" className="text-alert">{error || extraError} <button type="button" className="underline" onClick={()=>setAttempt(n=>n+1)}>Coba lagi</button></p>}
    {printError && <p role="alert" className="text-alert">{printError}</p>}
    {ready && type===PROCUREMENT && <Card><CardTitle title="Lead time per pemasok" hint="Mencakup semua PO dalam periode, tanpa filter produk." />
      {procurement?.suppliers.length ? <ul className="space-y-2 text-sm">{procurement.suppliers.map(row=><li key={row.supplier_id ?? "none"}>
        {String(suppliers.find(s=>s.id===row.supplier_id)?.name ?? "Pemasok tidak tersedia")}: rata-rata penerimaan pertama {row.observed_lead_time.first.average_days ?? "belum tersedia"} hari ({row.observed_lead_time.first.count} sampel),
        lengkap {row.observed_lead_time.complete.average_days ?? "belum tersedia"} hari ({row.observed_lead_time.complete.count} sampel)
      </li>)}</ul> : <p className="text-sm text-ink/60">Belum ada PO dalam periode ini.</p>}
    </Card>}
    <div className="grid gap-5 xl:grid-cols-3"><Card className="xl:col-span-2"><CardTitle title={type} hint={ready?sortedRows.length+" hasil setelah filter":undefined}/>
      {!shown.length?<p role="status" className="py-8 text-center text-sm text-ink/50">{error || (needsExtra && extraError)?"Data belum tersedia.":!ready?"Memuat...":"Tidak ada data untuk filter ini."}</p>:<div className="overflow-auto"><table className="w-full whitespace-nowrap text-left text-sm"><thead className="text-xs uppercase text-ink/45"><tr>{Object.keys(shown[0]).map(k=><th key={k} className="px-3 pb-3">{k.replace(/_/g," ")}</th>)}</tr></thead><tbody>{shown.map((row,index)=><tr key={index} className="border-t border-ink/10">{Object.entries(row).map(([key,value])=><td key={key} className="px-3 py-2.5">{reportCell(key,value)}</td>)}</tr>)}</tbody></table></div>}
      <div className="mt-4 flex justify-between text-sm"><span>Halaman {page+1}</span><div className="flex gap-3"><button disabled={page===0} onClick={()=>setPage(n=>Math.max(0,n-1))} className="text-teal disabled:opacity-40">Sebelumnya</button><button disabled={!ready || (page+1)*pageSize>=sortedRows.length} onClick={()=>setPage(n=>n+1)} className="text-teal disabled:opacity-40">Berikutnya</button></div></div>
    </Card><Card><CardTitle title="Preset laporan" hint="Simpan konfigurasi laporan yang sering dipakai."/><div className="space-y-3">{presets.filter(p=>types.includes(p.type)).map(p=><button key={p.id} onClick={()=>{setType(p.type);setPeriod(p.period);}} className="w-full rounded-xl border border-line bg-surface-soft/70 p-3 text-left dark:bg-white/5"><div className="flex justify-between gap-2"><span className="font-semibold">{p.name}</span><Badge tone="mute">{PERIODS.find(x=>x.value===p.period)?.label??p.period}</Badge></div><p className="text-sm text-ink/55">{p.type}</p>{p.note && <p className="text-xs text-ink/45">{p.note}</p>}</button>)}</div></Card></div>
    {form && <Modal title="Tambah preset laporan" onClose={()=>setForm(null)}><form onSubmit={submitPreset} className="grid gap-4"><label className="text-sm font-semibold">Nama laporan<input required value={form.name} onChange={e=>setForm({...form,name:e.target.value})} className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2" /></label><label className="text-sm font-semibold">Jenis laporan<select value={form.type} onChange={e=>setForm({...form,type:e.target.value})} className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2">{types.map(t=><option key={t}>{t}</option>)}</select></label><label className="text-sm font-semibold">Periode<select value={form.period} onChange={e=>setForm({...form,period:e.target.value})} className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2">{PERIODS.filter(p=>p.value!=="custom").map(p=><option key={p.value} value={p.value}>{p.label}</option>)}</select></label><label className="text-sm font-semibold">Catatan<textarea value={form.note} onChange={e=>setForm({...form,note:e.target.value})} className="mt-1 block w-full rounded-xl border border-line bg-surface px-3 py-2" /></label><div className="flex gap-2"><button type="button" onClick={()=>setForm(null)} className="rounded-full border border-line px-4 py-2">Batal</button><button type="submit" className="rounded-full bg-teal px-4 py-2 font-semibold text-white">Simpan</button></div></form></Modal>}
  </div>;
}
