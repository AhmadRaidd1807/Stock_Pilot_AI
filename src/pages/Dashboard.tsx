import { Select } from "../components/SearchCombobox";
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import AnalyticsPanel from "../components/AnalyticsPanel";
import { BarChart, Bar, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { accountRequest } from "../lib/accounts";
import { Badge, Card, ReloadButton, Skeleton, Modal, CountUp } from "../components/ui";
import { rupiah } from "../lib/format";
import { useAuth } from "../lib/auth";
interface Summary {
  sku: number; low: number; empty: number; value: string | null; units: number; revenue: string | null;
  procurement_attention?: number | null;
  expired: number; expiring: number; expiry_days: number;
  attention: {sku:string; name:string; stock:number; min_stock:number}[];
  activities: {type:string; qty:number; name:string; created_at:string}[];
  trend: { day: string; masuk: number; keluar: number; terjual: number }[];
}
const Head = ({ title, to, label }: { title: string; to?: string; label?: string }) => (
  <div className="mb-4 flex items-center justify-between gap-3">
    <h2 className="font-bold">{title}</h2>
    {to && <Link to={to} className="text-xs font-semibold text-teal hover:underline">{label}</Link>}
  </div>
);
const Stat = ({ label, value, tint, icon }: { label: string; value: string | number; tint: string; icon: string }) => (
  <Card className="flex items-center gap-3">
    <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tint}`}>
      <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
    </span>
    <div className="min-w-0">
      <p className="text-xs font-semibold uppercase text-ink/50">{label}</p>
      <p className="text-2xl font-bold tabular-nums">{typeof value === "number" ? <CountUp value={value} /> : value}</p>
    </div>
  </Card>
);
const TYPES: Record<string, string> = { in: "Masuk", out: "Keluar", adjustment: "Penyesuaian" };
const shortDay = (day: string) => new Date(day + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short" });

export default function Dashboard() {
  const { user } = useAuth();
  const [days,setDays] = useState(7);
  const [revision,refresh] = useState(0);
  const [summary,setSummary] = useState<{key:string;data:Summary}>();
  const [params,setParams] = useSearchParams();
  const productId=params.get("analitik");
  const requestKey=[user?.id,user?.role,days,revision].join(":");
  const data=summary?.key===requestKey?summary.data:undefined;
  const [alerts,setAlerts] = useState<{key:string;data:Record<string,number|null>}>();
  const [error,setError] = useState("");
  const [stockDetail,setStockDetail] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setError(""); setStockDetail(false);
    if(!user) return ()=>controller.abort();
    accountRequest<Summary>("/analytics/dashboard?days="+days,{signal:controller.signal})
      .then(value => { if (!controller.signal.aborted) setSummary({key:requestKey,data:value}); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  },[requestKey]);
  useEffect(()=>{
    const controller=new AbortController();
    if(!user)return ()=>controller.abort();
    accountRequest<Record<string,number|null>>("/smart-inventory/alerts",{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)setAlerts({key:requestKey,data:value});})
      .catch(()=>{if(!controller.signal.aborted)setAlerts(undefined);});
    return ()=>controller.abort();
  },[requestKey]);
  const alertData=alerts?.key===requestKey?alerts.data:undefined;
  const safe = data ? Math.max(data.sku - data.low - data.empty, 0) : 0;
  const manager = user?.role === "Owner" || user?.role === "Admin";
  return <div className="space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-2xl font-extrabold sm:text-3xl">Dashboard</h1>{user?.role!=="Staf"&&<Link to="/penerimaan" className="text-sm font-semibold text-teal">Buka penerimaan barang / scan QR PO</Link>}
      <div className="flex gap-2 text-sm">
        <Select aria-label="Periode transaksi" value={days} onChange={e=>setDays(Number(e.target.value))} className="rounded-xl border border-line bg-surface/80 px-3 py-2 text-sm font-medium text-ink shadow-sm">
          {[7,30,90].map(d=><option key={d} value={d}>{d} hari terakhir</option>)}
        </Select>
        <ReloadButton onClick={()=>refresh(n=>n+1)} />
      </div>
    </div>
    {error ? <p role="alert" className="text-alert">{error}</p> : !data ? <Skeleton variant="dashboard" /> : <>
      <Card>
        <Head title="Pemeriksaan kelengkapan operasional" to="/persediaan" label="Lihat persediaan" />
        {alertData?<div className="grid gap-2 text-sm sm:grid-cols-2">
          <p>Produk tanpa pemasok: {alertData.missing_supplier_products}</p>
          <p>Produk tanpa SKU: {alertData.missing_sku_products}</p>
          <p>Produk tanpa QR internal: {alertData.missing_internal_qr_products}</p>
          <p>Batch melebihi stok produk: {alertData.potential_batch_excess_products} produk perlu ditinjau</p>
          <p>Barcode retail: belum tersedia</p>
        </div>:<p className="text-sm text-ink/60">Pemeriksaan belum tersedia atau data melebihi batas.</p>}
        <p className="mt-2 text-xs text-ink/55">Jumlah batch yang lebih rendah dapat berasal dari stok tanpa batch. Data dibaca melalui beberapa permintaan.</p>
      </Card>
      <div className="grid items-start gap-5 xl:grid-cols-5">
        <div className="space-y-5 xl:col-span-3">
          <Card>
            <Head title="Perlu tindakan saat ini" to="/batch" label="Lihat batch" />
            <div className="grid grid-cols-2 gap-3 text-center sm:grid-cols-4">
              {([
                ["Stok habis", data.empty, "text-alert"],
                ["Stok rendah", data.low, "text-kardus"],
                ["Batch kedaluwarsa", data.expired, "text-alert"],
                ["Batch ≤ " + data.expiry_days + " hari lagi", data.expiring, "text-kardus"],
              ] as const).map(([label, value, color]) => <div key={label} className="rounded-xl bg-surface/80 py-3">
                <p className={`text-3xl font-extrabold tabular-nums ${value ? color : "text-ink/30"}`}>{value}</p>
                <p className="text-xs text-ink/60">{label}</p>
              </div>)}
            </div>
          </Card>
          <Card>
            <Head title="Produk prioritas" to="/persediaan" label="Lihat semua" />
            {!data.attention.length ? <p className="text-sm text-ink/60">Semua produk di atas minimum atau katalog kosong.</p> :
            <div className="overflow-x-auto"><table className="w-full text-left text-sm">
              <thead className="text-xs uppercase text-ink/45"><tr><th className="py-2">Produk</th><th className="text-right">Stok</th><th className="text-right">Min</th><th className="text-right">Status</th></tr></thead>
              <tbody>{data.attention.map(p=><tr key={p.sku} className="border-t border-ink/10">
                <td className="py-3"><span className="font-semibold">{p.name}</span><span className="block text-xs text-ink/45">{p.sku}</span></td>
                <td className="text-right tabular-nums">{p.stock}</td>
                <td className="text-right tabular-nums text-ink/50">{p.min_stock}</td>
                <td className="text-right"><Badge tone={p.stock === 0 ? "bad" : "warn"}>{p.stock === 0 ? "Habis" : "Rendah"}</Badge></td>
              </tr>)}</tbody>
            </table></div>}
          </Card>
        </div>
        <div className="space-y-5 xl:col-span-2">
          <Card>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="font-bold">Kondisi stok</h2>
              <button type="button" onClick={()=>setStockDetail(true)} className="text-xs font-semibold text-teal hover:underline">Detail</button>
            </div>
            <div className="flex h-2 overflow-hidden rounded-full bg-ink/10">
              {([[safe,"bg-teal"],[data.low,"bg-kardus"],[data.empty,"bg-alert"]] as const).map(([n,color]) =>
                <span key={color} className={color + " bar-grow"} style={{ width: (data.sku ? n / data.sku * 100 : 0) + "%" }} />)}
            </div>
            <dl className="mt-4 grid grid-cols-4 text-center">
              {([["Total",data.sku],["Aman",safe],["Rendah",data.low],["Habis",data.empty]] as const).map(([label,value]) =>
                <div key={label}><dt className="text-xs uppercase text-ink/45">{label}</dt><dd className="text-lg font-bold">{value}</dd></div>)}
            </dl>
          </Card>
          <div className="grid gap-4 sm:grid-cols-2">
            <Stat label="Unit terjual" value={data.units} tint="bg-teal/15 text-teal" icon="M5 8h14l-1 12H6zM9 8V6a3 3 0 0 1 6 0v2" />
            <Stat label="Total SKU" value={data.sku} tint="bg-kardus/20 text-kardus" icon="M3 8l9-5 9 5v8l-9 5-9-5zM3 8l9 5 9-5M12 13v8" />
            {(user?.role === "Owner" || user?.role === "Admin") && data.revenue != null && <div className="sm:col-span-2"><Stat label={`Penjualan tercatat (${days} hari)`} value={rupiah(Number(data.revenue))} tint="bg-signal/25 text-ink" icon="M3 17l6-6 4 4 8-9M15 6h6v6" /></div>}
            {(user?.role === "Owner" || user?.role === "Admin") && data.value != null && <div className="sm:col-span-2"><Stat label="Nilai persediaan saat ini" value={rupiah(Number(data.value))} tint="bg-teal/15 text-teal" icon="M3 6h18v12H3zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" /></div>}
          </div>
          {manager && <Card>
            <Head title="PO perlu ditindaklanjuti" to="/pengadaan" label="Lihat pengadaan" />
            <p className="text-2xl font-bold">{data.procurement_attention ?? "Tidak tersedia"}</p>
            <p className="text-sm text-ink/60">PO disetujui yang belum selesai diterima.</p>
          </Card>}
          <div className="reveal rounded-2xl bg-gradient-to-br from-teal to-ink p-6 text-white shadow-lg">
            <p className="text-xs font-semibold uppercase text-white/70">Jangan lupa</p>
            <p className="mt-1 text-xl font-bold">{data.low + data.empty ? `${data.low + data.empty} produk memiliki stok rendah atau habis` : "Tidak ada produk pada batas stok minimum"}</p>
            <Link to={manager ? "/asisten" : "/persediaan"} className="mt-4 inline-block rounded-full bg-surface px-4 py-2 text-xs font-bold text-ink">
              {manager ? "Buat draft pesanan" : "Cek persediaan"}
            </Link>
          </div>
        </div>
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <Head title="Pergerakan stok dan penjualan (unit)" />
          <div className="h-64"><ResponsiveContainer><BarChart data={data.trend}>
            <XAxis dataKey="day" tickFormatter={shortDay} tickLine={false} fontSize={12} />
            <YAxis allowDecimals={false} width={32} axisLine={false} tickLine={false} fontSize={12} />
            <Tooltip labelFormatter={shortDay} /><Legend />
            <Bar dataKey="masuk" name="Masuk" fill="#2f6b58" radius={[4,4,0,0]} />
            <Bar dataKey="keluar" name="Keluar" fill="#b08a5a" radius={[4,4,0,0]} />
            <Bar dataKey="terjual" name="Terjual" fill="#22312a" radius={[4,4,0,0]} />
          </BarChart></ResponsiveContainer></div>
        </Card>
        <Card className="xl:col-span-2">
          <Head title="Transaksi terbaru" to="/pergerakan" label="Lihat semua" />
          {!data.activities.length && <p className="text-sm text-ink/60">Belum ada transaksi.</p>}
          {data.activities.map((m,i)=><div key={i} className="flex justify-between gap-3 border-t border-ink/10 py-3 text-sm">
            <div className="min-w-0"><p className="font-semibold">{m.name}</p>
              <p className="text-xs text-ink/50">{new Date(m.created_at).toLocaleString("id-ID",{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}</p></div>
            <p className="shrink-0 text-right">{TYPES[m.type] ?? m.type}<span className="block font-bold tabular-nums">{m.qty} unit</span></p>
          </div>)}
        </Card>
      </div>
    </>}
    <AnalyticsPanel days={Math.max(30,days)} revision={revision} productId={productId} onCloseProduct={()=>{
      const next=new URLSearchParams(params); next.delete("analitik"); setParams(next,{replace:true});
    }} />
    {stockDetail && data && <Modal title="Detail kondisi stok" onClose={()=>setStockDetail(false)}>
      <p className="text-sm">{data.sku} produk: {safe} aman, {data.low} rendah, {data.empty} habis.</p>
      <ul className="mt-3 text-sm">{data.attention.map(p=><li key={p.sku} className="flex items-center justify-between gap-3 border-t border-ink/10 py-2">
        <span className="min-w-0"><b>{p.name}</b><span className="block text-xs text-ink/55">Stok {p.stock}, minimum {p.min_stock}</span></span>
        <Badge tone={p.stock === 0 ? "bad" : "warn"}>{p.stock === 0 ? "Habis" : "Rendah"}</Badge>
      </li>)}</ul>
      <Link to="/persediaan" className="mt-4 inline-block rounded-full bg-teal px-4 py-2 text-sm font-semibold text-white">Buka persediaan</Link>
    </Modal>}
  </div>;
}