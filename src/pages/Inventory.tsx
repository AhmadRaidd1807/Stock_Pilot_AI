import { useEffect, useMemo, useState } from "react";
import { getProducts } from "../lib/api";
import { rupiah, STATUS_UI, statusOf } from "../lib/format";
import { useAuth } from "../lib/auth";
import { Product } from "../lib/types";
import { Badge, Card } from "../components/ui";
export default function Inventory() {
  const { user } = useAuth();
  const [ps, setPs] = useState<Product[]>([]);
  const [q, setQ] = useState(""); const [cat, setCat] = useState("Semua"); const [st, setSt] = useState("Semua");
  useEffect(() => { getProducts().then(setPs); }, []);
  const cats = ["Semua", ...new Set(ps.map((p) => p.category))];
  const rows = useMemo(() => ps.filter((p) => (cat === "Semua" || p.category === cat) && (st === "Semua" || statusOf(p) === st) && (p.name + p.sku + p.supplier).toLowerCase().includes(q.toLowerCase())), [ps, q, cat, st]);
  const canEdit = user?.role !== "Staf";
  const actions = ["Stok masuk", "Stok keluar", ...(canEdit ? ["Penyesuaian stok"] : []), "Catat penjualan", "Scan barang"];
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-extrabold">Persediaan</h1><p className="text-ink/60">Katalog barang, pantau stok, dan catat pergerakan.</p></div>
        {canEdit && <button className="rounded-lg bg-teal px-4 py-2 text-sm font-semibold text-white">Tambah barang</button>}
      </div>
      <div className="flex flex-wrap gap-2">{actions.map((a) => <button key={a} className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold hover:border-teal">{a}</button>)}</div>
      <Card className="p-0">
        <div className="flex flex-wrap gap-2 border-b border-line p-4">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cari nama, SKU, atau supplier" aria-label="Cari barang" className="min-w-52 flex-1 rounded-lg border border-line bg-paper px-3 py-2 text-sm" />
          <select value={cat} onChange={(e) => setCat(e.target.value)} aria-label="Kategori" className="rounded-lg border border-line bg-paper px-3 py-2 text-sm">{cats.map((c) => <option key={c}>{c}</option>)}</select>
          <select value={st} onChange={(e) => setSt(e.target.value)} aria-label="Status" className="rounded-lg border border-line bg-paper px-3 py-2 text-sm"><option>Semua</option>{Object.entries(STATUS_UI).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-ink/55"><tr><th className="p-3">Produk</th><th>Kategori</th><th>Stok</th><th>Min</th><th>Harga beli</th><th>Supplier</th><th>Status</th></tr></thead>
          <tbody>{rows.map((p) => { const s = statusOf(p); return (
            <tr key={p.id} className="border-t border-line"><td className="p-3"><div className="font-semibold">{p.name}</div><div className="text-xs text-ink/50">{p.sku}</div></td>
              <td>{p.category}</td><td className="font-semibold">{p.stock} {p.unit}</td><td>{p.minStock}</td><td>{rupiah(p.buyPrice)}</td><td>{p.supplier}</td><td><Badge tone={STATUS_UI[s].tone}>{STATUS_UI[s].label}</Badge></td></tr>); })}
            {rows.length === 0 && <tr><td colSpan={7} className="p-8 text-center text-ink/60">Tidak ada barang yang cocok. Ubah kata kunci atau filter.</td></tr>}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
