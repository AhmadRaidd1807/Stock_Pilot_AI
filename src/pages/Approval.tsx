import { useEffect, useState } from "react";
import { decidePO, getPOs } from "../lib/api";
import { rupiah } from "../lib/format";
import { useAuth } from "../lib/auth";
import { PO } from "../lib/types";
import { Badge, Card } from "../components/ui";
const TABS = [["draft", "Menunggu"], ["approved", "Disetujui"], ["rejected", "Ditolak"]] as const;
export default function Approval() {
  const { user } = useAuth();
  const [pos, setPos] = useState<PO[]>([]); const [tab, setTab] = useState<PO["status"]>("draft"); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { getPOs().then(setPos); }, []);
  const isOwner = user?.role === "Owner";
  const list = pos.filter((p) => p.status === tab);
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-extrabold">Persetujuan PO</h1><p className="text-ink/60">{isOwner ? "Tinjau draft yang disiapkan AI sebelum dikirim ke supplier." : "Hanya Owner yang dapat menyetujui atau menolak PO."}</p></div>
      <div className="flex gap-2">{TABS.map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === k ? "bg-ink text-white" : "border border-line bg-white"}`}>{l} ({pos.filter((p) => p.status === k).length})</button>)}</div>
      {list.length === 0 && <p className="text-ink/60">Tidak ada PO pada tab ini.</p>}
      <div className="grid gap-4 md:grid-cols-2">
        {list.map((p) => { const total = p.items.reduce((s, i) => s + i.qty * i.unitCost, 0); const o = open === p.id; return (
          <Card key={p.id}>
            <div className="flex items-start justify-between"><div><h2 className="font-bold">{p.id}</h2><p className="text-sm text-ink/60">{p.supplier}</p></div><Badge tone={p.status === "draft" ? "warn" : p.status === "approved" ? "ok" : "mute"}>{p.status === "draft" ? "Menunggu" : p.status === "approved" ? "Disetujui" : "Ditolak"}</Badge></div>
            <div className="mt-3 grid grid-cols-2 text-sm"><div><div className="text-ink/55">Jumlah item</div><b>{p.items.length} SKU</b></div><div><div className="text-ink/55">Estimasi biaya</div><b>{rupiah(total)}</b></div></div>
            <p className="mt-2 text-xs text-ink/50">{p.createdBy} · {p.createdAt}</p>
            <button onClick={() => setOpen(o ? null : p.id)} className="mt-3 text-sm font-semibold text-teal">{o ? "Tutup detail" : "Tinjau detail"}</button>
            {o && <div className="mt-3 border-t border-line pt-3 text-sm">
              <ul>{p.items.map((i) => <li key={i.name} className="flex justify-between py-1"><span>{i.name} × {i.qty}</span><span>{rupiah(i.qty * i.unitCost)}</span></li>)}</ul>
              <p className="mt-2 border-l-2 border-signal pl-3"><b>Alasan AI:</b> {p.reason}</p>
              {isOwner && p.status === "draft" && <div className="mt-4 flex gap-2">
                <button onClick={() => decidePO(p.id, "approved").then(setPos)} className="rounded-lg bg-teal px-4 py-2 font-semibold text-white">Setujui</button>
                <button onClick={() => decidePO(p.id, "rejected").then(setPos)} className="rounded-lg border border-alert px-4 py-2 font-semibold text-alert">Tolak</button></div>}
            </div>}
          </Card>); })}
      </div>
    </div>
  );
}
