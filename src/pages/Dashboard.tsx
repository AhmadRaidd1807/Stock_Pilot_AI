import { useEffect, useState } from "react";
import { BarChart, Bar, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { accountRequest } from "../lib/accounts";
import { Card } from "../components/ui";
import { rupiah } from "../lib/format";
import { useAuth } from "../lib/auth";
interface Summary {
  sku: number; low: number; empty: number; value: string | null; units: number; revenue: string | null;
  expired: number; expiring: number; expiry_days: number;
  attention: {sku:string; name:string; stock:number; min_stock:number}[];
  activities: {type:string; qty:number; name:string; created_at:string}[];
  trend: { day: string; masuk: number; keluar: number; terjual: number }[];
}
export default function Dashboard() {
  const { user } = useAuth();
  const [days,setDays] = useState(7);
  const [revision,refresh] = useState(0);
  const [data,setData] = useState<Summary>();
  const [error,setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined); setError("");
    accountRequest<Summary>("/dashboard/summary?days="+days,{signal:controller.signal})
      .then(value => { if (!controller.signal.aborted) setData(value); })
      .catch(e => { if (!controller.signal.aborted) setError(e.message); });
    return () => controller.abort();
  },[days,revision,user?.id]);
  return <div className="space-y-5"><h1 className="text-2xl font-extrabold">Dashboard {user?.role}</h1>
    <label>Periode transaksi <select value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,30,90].map(d=><option key={d} value={d}>{d} hari</option>)}</select></label>
    <button className="ml-4 text-teal" onClick={()=>refresh(n=>n+1)}>Muat ulang</button>
    {error ? <p role="alert">{error}</p> : !data ? <p role="status">Memuat ringkasan…</p> : <>
      <div className="grid gap-3 sm:grid-cols-3">{Object.entries({
        "Total SKU":data.sku,"Stok rendah":data.low,"Stok habis":data.empty,"Unit terjual":data.units,
        ["Batch kedaluwarsa dalam "+data.expiry_days+" hari"]:data.expiring,"Batch sudah kedaluwarsa":data.expired,
        ...(data.value!==null?{"Nilai persediaan":rupiah(Number(data.value))}:{}),
        ...(data.revenue!==null?{"Penjualan":rupiah(Number(data.revenue))}:{})
      }).map(([label,value])=><Card key={label}><p>{label}</p><strong className="text-2xl">{value}</strong></Card>)}</div>
      <Card><h2 className="font-bold">Pergerakan stok dan penjualan (unit)</h2><div className="h-64"><ResponsiveContainer><BarChart data={data.trend}><XAxis dataKey="day"/><YAxis/><Tooltip/><Legend/><Bar dataKey="masuk" fill="#0e9477"/><Bar dataKey="keluar" fill="#f2b705"/><Bar dataKey="terjual" fill="#0f2a2e"/></BarChart></ResponsiveContainer></div></Card>
      <div className="grid gap-4 md:grid-cols-2"><Card><h2 className="font-bold">Produk prioritas</h2>
        {!data.attention.length && <p>Semua produk di atas minimum atau katalog kosong.</p>}
        {data.attention.map(p=><p key={p.sku}>{p.name} · {p.stock} unit (minimum {p.min_stock})</p>)}</Card>
        <Card><h2 className="font-bold">Transaksi stok terbaru</h2>{!data.activities.length && <p>Belum ada transaksi.</p>}
        {data.activities.map((m,i)=><p key={i}>{m.name} · {m.type} · {m.qty} unit</p>)}</Card></div>
    </>}</div>;
}
