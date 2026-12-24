import { FormEvent, useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { Badge, Card } from "../components/ui";

interface AuditRow {
  id: number;
  actor_id: string | null;
  actor_label: string | null;
  action: string;
  entity: string | null;
  description: string | null;
  result: string;
  created_at: string;
}

const pageSize = 25;
const control = "rounded-lg border border-line bg-paper px-3 py-2 text-sm disabled:opacity-50";

export default function Audit() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [action, setAction] = useState("");
  const [result, setResult] = useState("");
  const [query, setQuery] = useState({ action: "", result: "", page: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ offset: String(query.page * pageSize), limit: String(pageSize + 1) });
    if (query.action) params.set("action", query.action);
    if (query.result) params.set("result", query.result);
    setLoading(true);
    setError("");
    accountRequest<AuditRow[]>("/audit-logs?" + params, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Audit Log gagal dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query]);

  function filter(event: FormEvent) {
    event.preventDefault();
    setQuery({ action: action.trim(), result: result.trim(), page: 0 });
  }

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-extrabold">Audit Log</h1><p className="text-ink/60">Riwayat aktivitas yang tercatat di toko.</p></div>
    <Card className="p-0">
      <form onSubmit={filter} className="flex flex-wrap gap-2 border-b border-line p-4">
        <input className={control} aria-label="Filter aksi" placeholder="Kode aksi" maxLength={120} value={action} onChange={e => setAction(e.target.value)} />
        <input className={control} aria-label="Filter hasil" placeholder="Hasil, misalnya success" maxLength={80} value={result} onChange={e => setResult(e.target.value)} />
        <button className={control}>Terapkan</button>
        <button type="button" className={control} onClick={() => setQuery({ ...query })}>Muat ulang</button>
      </form>
      {loading ? <p role="status" className="p-4">Memuat aktivitas…</p> : error ? <p role="alert" className="p-4 text-alert">{error}</p> :
        !rows.length ? <p className="p-4">Belum ada aktivitas yang cocok.</p> :
        <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-sm">
          <thead className="text-ink/55"><tr><th className="p-3">Waktu</th><th>Aktor</th><th>Aksi</th><th>Objek</th><th>Keterangan</th><th>Hasil</th></tr></thead>
          <tbody>{rows.slice(0, pageSize).map(row => <tr key={row.id} className="border-t border-line">
            <td className="whitespace-nowrap p-3">{new Date(row.created_at).toLocaleString("id-ID")}</td>
            <td>{row.actor_label || row.actor_id || "Sistem"}</td><td className="font-mono text-xs">{row.action}</td>
            <td>{row.entity}</td><td>{row.description}</td><td><Badge tone={row.result === "success" ? "ok" : "mute"}>{row.result}</Badge></td>
          </tr>)}</tbody>
        </table></div>}
      <div className="flex items-center gap-2 p-4">
        <button className={control} disabled={loading || !query.page} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Sebelumnya</button>
        <span className="text-sm">Halaman {query.page + 1}</span>
        <button className={control} disabled={loading || !!error || rows.length <= pageSize} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Berikutnya</button>
      </div>
    </Card>
  </div>;
}
