import { useEffect, useState } from "react";
import { getAudit } from "../lib/api";
import { AuditEntry } from "../lib/types";
import { Badge, Card } from "../components/ui";
export default function Audit() {
  const [rows, setRows] = useState<AuditEntry[]>([]); const [who, setWho] = useState("Semua"); const [res, setRes] = useState("Semua");
  useEffect(() => { getAudit().then(setRows); }, []);
  const shown = rows.filter((r) => (who === "Semua" || r.role === who) && (res === "Semua" || r.result === res));
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-extrabold">Audit Log</h1><p className="text-ink/60">Catatan aktivitas sistem, hanya bisa dibaca.</p></div>
      <Card className="p-0">
        <div className="flex gap-2 border-b border-line p-4">
          <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Peran" className="rounded-lg border border-line bg-paper px-3 py-2 text-sm">{["Semua", "AI", "Owner", "Admin", "Staf"].map((x) => <option key={x}>{x}</option>)}</select>
          <select value={res} onChange={(e) => setRes(e.target.value)} aria-label="Hasil" className="rounded-lg border border-line bg-paper px-3 py-2 text-sm">{["Semua", "Berhasil", "Menunggu", "Ditolak"].map((x) => <option key={x}>{x}</option>)}</select>
        </div>
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-ink/55"><tr><th className="p-3">Waktu</th><th>Aktor</th><th>Aksi</th><th>Objek</th><th>Keterangan</th><th>Hasil</th></tr></thead>
          <tbody>{shown.map((r, i) => (<tr key={i} className="border-t border-line"><td className="p-3 whitespace-nowrap text-ink/60">{r.time}</td>
            <td><div className="font-semibold">{r.actor}</div><Badge tone={r.role === "AI" ? "warn" : "mute"}>{r.role}</Badge></td>
            <td className="font-mono text-xs">{r.action}</td><td>{r.entity}</td><td>{r.desc}</td><td><Badge tone={r.result === "Berhasil" ? "ok" : r.result === "Menunggu" ? "warn" : "bad"}>{r.result}</Badge></td></tr>))}</tbody>
        </table></div>
      </Card>
    </div>
  );
}
