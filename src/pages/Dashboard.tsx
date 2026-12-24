import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { getActivities, getMovement, getPOs, getProducts } from "../lib/api";
import { daysUntil, rupiah, STATUS_UI, statusOf } from "../lib/format";
import { useAuth } from "../lib/auth";
import { Activity, Movement, PO, Product } from "../lib/types";
import { Badge, Card, CardTitle } from "../components/ui";
const COLORS = ["#0e9477", "#0f2a2e", "#f2b705", "#7aa89d", "#c2410c"];
export default function Dashboard() {
  const { user } = useAuth();
  const [ps, setPs] = useState<Product[]>([]); const [pos, setPos] = useState<PO[]>([]);
  const [mv, setMv] = useState<Movement[]>([]); const [acts, setActs] = useState<Activity[]>([]);
  useEffect(() => { getProducts().then(setPs); getPOs().then(setPos); getMovement().then(setMv); getActivities().then(setActs); }, []);
  const need = ps.filter((p) => statusOf(p) !== "aman").sort((a, b) => a.stock / a.minStock - b.stock / b.minStock);
  const critical = need.filter((p) => ["habis", "kritis"].includes(statusOf(p)));
  const expiring = ps.filter((p) => p.nearestExpiry && daysUntil(p.nearestExpiry) <= 30);
  const pending = pos.filter((p) => p.status === "draft");
  const stats = [
    ["Nilai persediaan", rupiah(ps.reduce((s, p) => s + p.stock * p.buyPrice, 0)), "bg-teal"],
    ["Jenis barang (SKU)", `${ps.length} produk`, "bg-ink"],
    ["Stok di bawah minimum", `${need.length} barang`, "bg-alert"],
    ["PO menunggu persetujuan", `${pending.length} PO`, "bg-signal"],
  ];
  const bar = ps.map((p) => ({ name: p.name.split(" ").slice(0, 2).join(" "), Stok: p.stock, Minimum: p.minStock }));
  const byCat = Object.entries(ps.reduce<Record<string, number>>((a, p) => ({ ...a, [p.category]: (a[p.category] ?? 0) + p.stock * p.buyPrice }), {})).map(([name, value]) => ({ name, value }));
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-extrabold">Selamat pagi, {user?.name}!</h1><p className="text-ink/60">Kondisi persediaan toko hari ini.</p></div>
        {user?.role !== "Staf" && <Link to="/asisten" className="rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white">Tanya StockPilot AI</Link>}
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {stats.map(([l, v, c]) => (
          <div key={l} className="overflow-hidden rounded-xl border border-line bg-white"><div className={`h-1 ${c}`} /><div className="p-4"><div className="text-sm text-ink/60">{l}</div><div className="mt-1 text-xl font-extrabold">{v}</div></div></div>))}
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardTitle title="Stok kritis" hint="Urut dari yang paling mendesak" right={<Link to="/persediaan" className="text-sm font-semibold text-teal">Lihat semua</Link>} />
          <div className="overflow-x-auto"><table className="w-full min-w-[480px] text-left text-sm">
            <thead className="text-ink/55"><tr><th className="pb-2">Produk</th><th>SKU</th><th>Stok</th><th>Min</th><th>Status</th></tr></thead>
            <tbody>{need.slice(0, 6).map((p) => (
              <tr key={p.id} className="border-t border-line"><td className="py-2 font-semibold">{p.name}</td><td className="text-ink/55">{p.sku}</td>
                <td className="font-semibold text-alert">{p.stock} {p.unit}</td><td>{p.minStock}</td><td><Badge tone={STATUS_UI[statusOf(p)].tone}>{STATUS_UI[statusOf(p)].label}</Badge></td></tr>))}</tbody>
          </table></div>
        </Card>
        <section className="rounded-xl bg-ink p-5 text-white">
          <div className="flex items-center justify-between"><h2 className="font-bold">Catatan AI hari ini</h2><span className="rounded-full bg-signal px-2 py-0.5 text-xs font-bold text-ink">Contoh</span></div>
          <ul className="mt-4 space-y-3 text-sm leading-relaxed">
            <li className="border-l-2 border-signal pl-3"><b>{critical.length} produk</b> berstatus kritis atau habis dan perlu dipesan segera.</li>
            <li className="border-l-2 border-signal pl-3"><b>{need.length} produk</b> berada di bawah stok minimum.</li>
            <li className="border-l-2 border-signal pl-3"><b>{expiring.length} produk</b> mendekati kedaluwarsa dalam 30 hari.</li>
            <li className="border-l-2 border-signal pl-3"><b>{pending.length} draft PO</b> menunggu persetujuan Owner.</li>
          </ul>
          <Link to="/persetujuan" className="mt-5 block rounded-lg bg-teal py-2 text-center text-sm font-semibold">Tinjau draft PO</Link>
        </section>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardTitle title="Stok vs minimum" hint="Batang stok di bawah minimum perlu dipesan" />
          <div className="h-64"><ResponsiveContainer><BarChart data={bar}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 11 }} interval={0} angle={-25} textAnchor="end" height={56} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
            <Bar dataKey="Stok" fill="#0e9477" radius={[4, 4, 0, 0]} /><Bar dataKey="Minimum" fill="#0f2a2e" radius={[4, 4, 0, 0]} /></BarChart></ResponsiveContainer></div></Card>
        <Card><CardTitle title="Nilai per kategori" />
          <div className="h-64"><ResponsiveContainer><PieChart><Pie data={byCat} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80}>{byCat.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}</Pie><Tooltip formatter={(v) => rupiah(Number(v))} /><Legend /></PieChart></ResponsiveContainer></div></Card>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><CardTitle title="Pergerakan stok 7 hari" />
          <div className="h-56"><ResponsiveContainer><LineChart data={mv}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="hari" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
            <Line type="monotone" dataKey="masuk" name="Stok masuk" stroke="#0e9477" strokeWidth={2} /><Line type="monotone" dataKey="keluar" name="Stok keluar" stroke="#c2410c" strokeWidth={2} /></LineChart></ResponsiveContainer></div></Card>
        <Card><CardTitle title="Aktivitas terbaru" right={user?.role !== "Staf" ? <Link to="/audit" className="text-sm font-semibold text-teal">Audit log</Link> : undefined} />
          <ul className="space-y-3 text-sm">{acts.map((a, i) => <li key={i}><div className="flex justify-between text-xs text-ink/50"><span>{a.who}</span><span>{a.time}</span></div><div>{a.text}</div></li>)}</ul></Card>
      </div>
    </div>
  );
}
