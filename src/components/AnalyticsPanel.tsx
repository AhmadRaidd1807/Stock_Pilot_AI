import { useEffect, useState } from "react";
import { Bar, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { analyticsReason, buildForecastSeries } from "../lib/reporting";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { Badge, Card, Modal } from "./ui";

type Item = {
  product_id:string; sku:string; name:string; unit:string;
  period_start:string; period_end:string; warnings:string[];
  quality_details:{recording_coverage:string; observed_period_start:string|null; observed_days:number; forecast_eligible:boolean; forecast_reason:string; recommendation_reason:string};
  demand:{recorded_total:number; observed_per_calendar_day:string|null; daily_recorded:{day:string;qty:number}[]};
  inventory:{stock:number;min_stock:number;days_of_cover:string|null};
  risk:{out_of_stock:boolean;at_or_below_minimum:boolean};
  forecast:{daily:string|null;total:string|null;horizon_days:number};
  expiry:{expired_qty:number;within_7_qty:number;within_14_qty:number;within_30_qty:number;earliest_upcoming:string|null};
  procurement?:{recommended_quantity:number|null;ordered_remaining:number};
};
type Page = {items:Item[];offset:number;limit:number;has_more:boolean;warnings:string[]};

interface Props {days?:number;revision?:number;productId?:string|null;onCloseProduct?:()=>void}
export default function AnalyticsPanel({days=30,revision=0,productId,onCloseProduct}:Props) {
  const {user}=useAuth();
  const [page,setPage]=useState<Page>(); const [error,setError]=useState("");
  const [loading,setLoading]=useState(true); const [offset,setOffset]=useState(0);
  const [loadedFor,setLoadedFor]=useState("");
  const [retry,setRetry]=useState(0); const [selected,setSelected]=useState<Item>();
  const [linkedItem,setLinkedItem]=useState<{key:string;item:Item}>();
  const [linkedError,setLinkedError]=useState("");
  const accessKey=user ? `${user.id}:${user.role}` : "";
  const pageKey=[accessKey,days,revision,offset,retry].join(":");
  const detailKey=[accessKey,productId,days,revision].join(":");
  useEffect(()=>{
    if(!accessKey || !productId) return;
    const controller=new AbortController();
    setLinkedError("");
    accountRequest<Item>("/analytics/products/"+encodeURIComponent(productId)+"?days="+days,{signal:controller.signal})
      .then(item=>{if(!controller.signal.aborted)setLinkedItem({key:detailKey,item});})
      .catch((e:unknown)=>{if(!controller.signal.aborted)setLinkedError(e instanceof Error?e.message:"Gagal memuat detail analitik.");});
    return ()=>controller.abort();
  },[detailKey]);
  useEffect(()=>{ setOffset(0); setSelected(undefined); setPage(undefined); },[accessKey]);
  useEffect(()=>{
    const c=new AbortController(); setLoading(true); setError(""); setPage(undefined); setLoadedFor(""); setSelected(undefined);
    if(!accessKey) return ()=>c.abort();
    accountRequest<Page>(`/analytics/products?days=${days}&horizon=14&limit=10&offset=${offset}`,{signal:c.signal})
      .then(result=>{if(!c.signal.aborted){setPage(result);setLoadedFor(pageKey);}})
      .catch((e:unknown)=>{if(!c.signal.aborted)setError(e instanceof Error?e.message:"Gagal memuat analitik.");})
      .finally(()=>{if(!c.signal.aborted)setLoading(false);});
    return ()=>c.abort();
  },[pageKey]);
  const active=productId?(linkedItem?.key===detailKey?linkedItem.item:undefined):loadedFor===pageKey?selected:undefined;
  const close=()=>{setSelected(undefined); if(productId)onCloseProduct?.();};
  return <Card>
    <div className="flex flex-wrap items-center justify-between gap-2"><div>
      <h2 className="text-lg font-bold">Analitik produk</h2>
      <p className="text-sm text-ink/60">Penjualan tercatat selama {days} hari selesai; data dapat belum lengkap.</p>
    </div><button type="button" className="text-sm font-semibold text-teal" onClick={()=>setRetry(n=>n+1)}>Muat ulang</button></div>
    {(!accessKey || loading || (loadedFor!==pageKey && !error)) ? <p className="py-5 text-sm text-ink/60" role="status">Memuat analitik…</p> : error ?
      <p className="py-4 text-sm text-alert" role="alert">{error}</p> : !page?.items.length ?
      <p className="py-5 text-sm text-ink/60">Tidak ada produk pada halaman ini.</p> : <>
      <div className="mt-4 overflow-x-auto"><table className="w-full text-left text-sm">
        <thead className="text-xs uppercase text-ink/50"><tr><th className="py-2">Produk</th><th>Stok</th><th>Terjual tercatat</th><th>Kedaluwarsa / ≤30 hari</th><th>Prediksi</th></tr></thead>
        <tbody>{page.items.map(item=><tr key={item.product_id} className="border-t border-ink/10">
          <td className="py-3"><button className="text-left font-semibold text-teal hover:underline" onClick={()=>setSelected(item)}>{item.name}</button><span className="block text-xs text-ink/50">{item.sku}</span></td>
          <td>{item.inventory.stock} {item.unit}</td><td>{item.demand.recorded_total} {item.unit}</td>
          <td>{item.expiry.expired_qty+item.expiry.within_7_qty+item.expiry.within_14_qty+item.expiry.within_30_qty} {item.unit}</td>
          <td><Badge tone={item.quality_details.forecast_eligible?"ok":"mute"}>{item.quality_details.forecast_eligible?"Tersedia":"Belum tersedia"}</Badge></td>
        </tr>)}</tbody></table></div>
      <div className="mt-3 flex items-center justify-between text-sm"><span>Halaman produk mulai {offset+1}</span><div className="flex gap-3">
        <button disabled={offset===0} onClick={()=>setOffset(n=>Math.max(0,n-10))} className="font-semibold text-teal disabled:opacity-40">Sebelumnya</button>
        <button disabled={!page.has_more} onClick={()=>setOffset(n=>n+10)} className="font-semibold text-teal disabled:opacity-40">Berikutnya</button>
      </div></div>
    </>}
    <p className="mt-4 text-xs text-ink/55">Prediksi ditahan jika cakupan penjualan atau histori belum memenuhi syarat.</p>
    {productId && !active && <Modal title="Analitik produk" onClose={close}><p role={linkedError?"alert":"status"}>{linkedError || "Memuat detail analitik."}</p></Modal>}
    {active && <Modal title={`Analitik ${active.name}`} onClose={close}>
      <div className="space-y-3 text-sm"><p>{active.sku} · stok {active.inventory.stock} {active.unit} · minimum {active.inventory.min_stock}</p>
        <p>Periode {active.period_start} sampai {active.period_end} · terjual tercatat {active.demand.recorded_total} {active.unit}.</p>
        <p>Pengamatan efektif: {active.quality_details.observed_period_start ?? "Tidak tersedia"} sampai {active.period_end} ({active.quality_details.observed_days} hari). {active.quality_details.recording_coverage === "verified_history" ? "Cakupan terverifikasi." : "Kelengkapan catatan belum terverifikasi."}</p>
        <p>Rata-rata catatan per hari: {active.demand.observed_per_calendar_day ?? "Tidak tersedia"}. Ini bukan estimasi permintaan pasar.</p>
        {!active.demand.daily_recorded.length ? <p>Riwayat penjualan tidak tersedia untuk ditampilkan.</p> : <div className="h-48" aria-label="Grafik penjualan tercatat dan perkiraan jika tersedia"><ResponsiveContainer><ComposedChart data={buildForecastSeries(active.demand.daily_recorded,active.period_end,active.forecast.daily,active.forecast.horizon_days,active.quality_details.forecast_eligible)}>
          <XAxis dataKey="day" tickFormatter={v=>String(v).slice(5)} fontSize={10} minTickGap={20}/><YAxis width={32} fontSize={10}/><Tooltip/><Legend/>
          <ReferenceLine x={active.period_end} stroke="#8a806c" strokeDasharray="3 3"/>
          <Bar dataKey="recorded" name="Penjualan tercatat" fill="#2f6b58"/>
          {active.quality_details.forecast_eligible && active.forecast.daily!==null && <Line dataKey="forecast" name="Perkiraan penjualan tercatat" stroke="#b06d2e" dot={false} strokeWidth={2}/>}
        </ComposedChart></ResponsiveContainer></div>}
        <p>Prediksi {active.forecast.horizon_days} hari: {active.forecast.total === null ? "Tidak tersedia — " + analyticsReason(active.quality_details.forecast_reason) : `${active.forecast.total} ${active.unit} (estimasi)`}.</p>
        <p>Perkiraan stok bertahan: {active.inventory.days_of_cover===null?"Tidak tersedia":active.inventory.days_of_cover+" hari"}. Kondisi stok: {active.risk.out_of_stock?"Habis":active.risk.at_or_below_minimum?"Rendah":"Aman"}.</p>
        <dl className="grid grid-cols-2 gap-2">
          {([["Kedaluwarsa",active.expiry.expired_qty],["0–7 hari lagi",active.expiry.within_7_qty],
            ["8–14 hari lagi",active.expiry.within_14_qty],["15–30 hari lagi",active.expiry.within_30_qty]] as const)
            .map(([label,qty])=><div key={label}><dt className="text-ink/60">{label}</dt><dd>{qty} {active.unit}</dd></div>)}
        </dl>
        {(user?.role==="Owner" || user?.role==="Admin") && active.procurement && <p>Pengadaan: {active.procurement.recommended_quantity === null ? `Ditahan — ${analyticsReason(active.quality_details.recommendation_reason)}` : `${active.procurement.recommended_quantity} ${active.unit}`}; sisa pesanan {active.procurement.ordered_remaining} {active.unit}.</p>}
        <ul className="list-disc space-y-1 pl-4 text-xs text-ink/60">{active.warnings.map(w=><li key={w}>{w}</li>)}</ul>
      </div>
    </Modal>}
  </Card>;
}
