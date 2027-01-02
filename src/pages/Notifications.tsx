import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Card, ReloadButton, Skeleton } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";

type Item = {
  id: string; kind: string; severity: "info" | "warning" | "critical"; title: string; body: string;
  ai_summary: string | null; created_at: string; is_read: boolean;
};
const PAGE = 20;
const TONE = { info: "ok", warning: "warn", critical: "bad" } as const;
const LEVEL = { info: "Info", warning: "Perhatian", critical: "Mendesak" };
const REPORTS = ["briefing", "mingguan", "laporan"];

export default function Notifications() {
  const { user } = useAuth();
  const manager = user?.role !== "Staf";
  const [items, setItems] = useState<Item[]>([]);
  const [unread, setUnread] = useState(0);
  const [onlyUnread, setOnlyUnread] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const data = await accountRequest<{ unread: number; items: Item[] }>(`/notifications?limit=${limit}&unread=${onlyUnread}`);
      setItems(data.items); setUnread(data.unread);
    } catch (e) { setError(e instanceof Error ? e.message : "Notifikasi gagal dimuat."); }
    finally { setLoading(false); }
  }, [limit, onlyUnread]);
  useEffect(() => { void load(); }, [load]);

  async function markRead(ids: string[] | null) {
    try {
      await accountRequest("/notifications/read", { method: "POST", body: JSON.stringify({ ids }) });
      await load();
      window.dispatchEvent(new Event("notifications-changed"));
    } catch (e) { setError(e instanceof Error ? e.message : "Gagal menandai dibaca."); }
  }
  async function summarize(id: string) {
    setBusy(id); setError("");
    try {
      const { summary } = await accountRequest<{ summary: string }>(`/notifications/${id}/ai-summary`, { method: "POST" }, 35000);
      setItems((prev) => prev.map((x) => x.id === id ? { ...x, ai_summary: summary } : x));
    } catch (e) { setError(e instanceof Error ? e.message : "Ringkasan AI gagal."); }
    finally { setBusy(""); }
  }

  const link = (kind: string) => !manager ? null
    : kind === "draft_po" ? ["/persetujuan", "Buka persetujuan"]
    : kind === "kegagalan" ? ["/jadwal", "Lihat riwayat tugas"] : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold">Notifikasi</h1>
          <p className="text-sm text-ink/60">{unread} belum dibaca</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button aria-pressed={onlyUnread} onClick={() => { setOnlyUnread(!onlyUnread); setLimit(PAGE); }} className={`rounded-full px-4 py-2 text-sm font-semibold ${onlyUnread ? "bg-ink text-white" : "border border-line bg-surface"}`}>Belum dibaca saja</button>
          <button onClick={() => void markRead(null)} disabled={!unread} className="rounded-full border border-line bg-surface px-4 py-2 text-sm font-semibold disabled:opacity-50">Tandai semua dibaca</button>
          <ReloadButton onClick={() => void load()} />
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl bg-alert/10 px-4 py-3 text-sm text-alert">{error}</p>}
      {loading ? <Skeleton variant="list" /> : !items.length ? (!error && <Card><p>Belum ada notifikasi.</p></Card>) : (
        <div className="space-y-3">
          {items.map((n) => {
            const target = link(n.kind);
            return (
              <Card key={n.id} className={n.is_read ? "opacity-70" : ""}>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge tone={TONE[n.severity]}>{LEVEL[n.severity]}</Badge>
                  <h2 className="font-bold">{n.title}</h2>
                  <span className="text-xs text-ink/45">{new Date(n.created_at).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" })}</span>
                </div>
                <p className="mt-2 whitespace-pre-line text-sm">{n.body}</p>
                {n.ai_summary && <div className="mt-3 rounded-xl bg-teal/10 p-3 text-sm"><p className="font-semibold text-teal">Ringkasan AI</p><p className="whitespace-pre-line">{n.ai_summary}</p></div>}
                <div className="mt-3 flex flex-wrap items-center gap-3 text-sm font-semibold text-teal">
                  {manager&&n.kind==="draft_po"&&<Link to="/penerimaan" onClick={()=>void markRead([n.id])}>Buka penerimaan barang</Link>}{target && <Link to={target[0]} onClick={() => void markRead([n.id])}>{target[1]}</Link>}
                  {manager && REPORTS.includes(n.kind) && !n.ai_summary && <button onClick={() => void summarize(n.id)} disabled={!!busy} className="disabled:opacity-50">{busy === n.id ? "Menulis ringkasan..." : "Tulis ringkasan AI"}</button>}
                  {!n.is_read && <button onClick={() => void markRead([n.id])}>Tandai dibaca</button>}
                </div>
              </Card>
            );
          })}
          {items.length >= limit && limit < 100 && <button onClick={() => setLimit(limit + PAGE)} className="w-full rounded-full border border-line bg-surface py-2 text-sm font-semibold">Tampilkan lebih banyak</button>}
        </div>
      )}
    </div>
  );
}