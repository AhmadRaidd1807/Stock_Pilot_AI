import { useEffect, useState } from "react";
import { accountRequest } from "../lib/accounts";
import { Badge, Card } from "../components/ui";

interface AuditRow {
  id: number;
  actor_id: string | null;
  actor_label: string | null;
  entity: string | null;
  description: string | null;
  result: string;
  created_at: string;
}

const RESULTS = {
  success: { label: "Berhasil", tone: "ok" },
  pending: { label: "Menunggu", tone: "warn" },
  rejected: { label: "Ditolak", tone: "bad" },
  failed: { label: "Gagal", tone: "bad" },
} as const;
const pageSize = 25;
const button = "rounded-lg border border-line bg-white px-3 py-2 text-sm font-semibold hover:border-teal disabled:opacity-40 disabled:hover:border-line";

const result = (value: string) => RESULTS[value as keyof typeof RESULTS] ?? { label: value, tone: "mute" as const };
// ID mentah tidak berguna bagi pembaca, jadi disembunyikan.
const target = (value: string | null) => (value && !/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value) ? value : "");
const time = (value: string) => new Date(value).toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
const day = (value: string) => new Date(value).toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric" });

export default function Audit() {
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [query, setQuery] = useState({ result: "", page: 0 });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({ offset: String(query.page * pageSize), limit: String(pageSize + 1) });
    if (query.result) params.set("result", query.result);
    setLoading(true);
    setError("");
    accountRequest<AuditRow[]>("/audit-logs?" + params, { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setRows(data); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "Audit Log gagal dimuat."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [query]);

  const shown = rows.slice(0, pageSize);
  const days = [...new Set(shown.map(row => day(row.created_at)))];

  return <div className="max-w-3xl space-y-5">
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-extrabold">Audit Log</h1><p className="text-ink/60">Siapa melakukan apa di toko, dan hasilnya.</p></div>
      <button className={button} onClick={() => setQuery({ ...query })}>Muat ulang</button>
    </div>
    <div className="flex flex-wrap gap-2" role="group" aria-label="Saring hasil">
      {[["", "Semua"], ...Object.entries(RESULTS).map(([key, value]) => [key, value.label])].map(([key, label]) =>
        <button key={key} aria-pressed={query.result === key} onClick={() => setQuery({ result: key, page: 0 })}
          className={`rounded-full px-4 py-2 text-sm font-semibold ${query.result === key ? "bg-ink text-white" : "border border-line bg-white"}`}>{label}</button>)}
    </div>
    {loading ? <p role="status">Memuat aktivitas…</p>
      : error ? <p role="alert" className="text-alert">{error}</p>
      : !shown.length ? <Card><p>Belum ada aktivitas untuk saringan ini.</p></Card>
      : days.map(date => <section key={date}>
        <h2 className="mb-2 text-sm font-bold text-ink/60">{date}</h2>
        <Card className="divide-y divide-line py-1">
          {shown.filter(row => day(row.created_at) === date).map(row => <article key={row.id} className="flex gap-3 py-3">
            <time className="w-12 shrink-0 text-sm tabular-nums text-ink/50">{time(row.created_at)}</time>
            <div className="min-w-0 flex-1 break-words">
              <p className="text-sm font-semibold">{row.description || "Aktivitas tercatat"}</p>
              <p className="text-sm text-ink/60">{[row.actor_label || "Sistem", target(row.entity)].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="shrink-0"><Badge tone={result(row.result).tone}>{result(row.result).label}</Badge></div>
          </article>)}
        </Card>
      </section>)}
    <div className="flex items-center gap-3">
      <button className={button} disabled={loading || !query.page} onClick={() => setQuery({ ...query, page: query.page - 1 })}>Sebelumnya</button>
      <span className="text-sm text-ink/60">Halaman {query.page + 1}</span>
      <button className={button} disabled={loading || !!error || rows.length <= pageSize} onClick={() => setQuery({ ...query, page: query.page + 1 })}>Berikutnya</button>
    </div>
  </div>;
}
