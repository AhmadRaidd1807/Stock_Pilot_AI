import { FormEvent, useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, Card, CardTitle, ButtonSpinner } from "../components/ui";
import { accountRequest } from "../lib/accounts";

interface Run {
  id: string; instruction: string; mode: "llm" | "simulasi"; created_at: string; answer: string | null;
  status: "running" | "waiting_approval" | "completed" | "failed";
  plan: string[]; steps: { tool: string; summary: string; ok: boolean }[];
}
const STATUS = {
  running: { label: "Berjalan", tone: "mute" }, waiting_approval: { label: "Menunggu persetujuan", tone: "warn" },
  completed: { label: "Selesai", tone: "ok" }, failed: { label: "Gagal", tone: "bad" },
} as const;
const TOOL_LABEL: Record<string, string> = {
  get_inventory_status: "Membaca stok", get_sales_history: "Membaca penjualan",
  calculate_reorder_recommendation: "Menghitung kebutuhan", create_purchase_order_draft: "Membuat draft PO",
};
const HINTS = ["Periksa barang yang berisiko habis dalam 7 hari", "Buat draft pengadaan untuk barang yang stoknya rendah"];

export default function Assistant() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState("");
  const [mode, setMode] = useState<string | null>("llm");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await accountRequest<{ mode: string | null; runs: Run[] }>("/agent/runs");
      setMode(data.mode);
      setRuns(data.runs);
    } catch (e) { setError(e instanceof Error ? e.message : "Riwayat tugas gagal dimuat."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function send(instruction: string) {
    if (instruction.trim().length < 3 || busy) return;
    setBusy(true);
    setError("");
    try {
      const run = await accountRequest<Run>("/agent/runs", { method: "POST", body: JSON.stringify({ instruction }) }, 180000);
      setText("");
      setRuns(list => [run, ...list]);
      setSelected(run.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Tugas gagal dijalankan.");
      await load();
    } finally { setBusy(false); }
  }
  function submit(event: FormEvent) { event.preventDefault(); void send(text); }
  const run = runs.find(r => r.id === selected) ?? runs[0];

  return <div className="space-y-5">
    <div><h1 className="text-2xl font-extrabold">Asisten AI</h1><p className="text-ink/60">Beri tugas soal stok. Pesanan hanya jadi kalau Owner menyetujui.</p></div>
    {mode === "simulasi" && <p className="rounded-lg bg-signal/20 p-3 text-sm">Mode simulasi: model AI tidak dipakai. Data dan draft PO tetap asli.</p>}
    {mode === null && <p className="rounded-lg bg-signal/20 p-3 text-sm">Agen belum dikonfigurasi. Isi LLM_API_KEY dan LLM_MODEL di backend.</p>}
    <Card>
      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="task" className="block text-sm font-bold">Instruksi</label>
        <textarea id="task" rows={3} maxLength={1000} value={text} onChange={e => setText(e.target.value)}
          placeholder="Contoh: siapkan pesanan untuk barang yang akan habis minggu ini" className="w-full rounded-lg border border-line bg-paper p-3 text-base" />
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          {HINTS.map(hint => <button type="button" key={hint} disabled={busy} onClick={() => setText(hint)}
            className="rounded-lg border border-line px-3 py-2 text-left text-sm hover:border-teal">{hint}</button>)}
          <button disabled={busy || !mode || text.trim().length < 3} className="rounded-lg bg-teal px-5 py-2.5 font-semibold text-white disabled:opacity-40 sm:ml-auto">{busy ? <ButtonSpinner /> : "Jalankan"}</button>
        </div>
      </form>
      {error && <p role="alert" className="mt-3 text-sm text-alert">{error}</p>}
    </Card>
    {run && <div className="grid items-start gap-4 lg:grid-cols-3">
      <Card className="min-w-0 lg:col-span-2">
        <CardTitle title="Hasil" hint={run.instruction} right={<Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>} />
        <p className="whitespace-pre-wrap text-sm leading-relaxed">{(run.answer || "Belum ada jawaban.").split("**").map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part)}</p>
        {run.status === "waiting_approval" && <Link to="/persetujuan" className="mt-4 inline-block rounded-lg bg-ink px-4 py-2 text-sm font-semibold text-white">Tinjau draft PO</Link>}
        {run.plan.length > 0 && <><h3 className="mt-5 text-sm font-bold">Rencana</h3><ol className="mt-1 list-decimal pl-5 text-sm">{run.plan.map((step, i) => <li key={i}>{step}</li>)}</ol></>}
        {run.steps.length > 0 && <><h3 className="mt-5 text-sm font-bold">Yang dijalankan</h3>
          <ul className="mt-1 divide-y divide-line text-sm">{run.steps.map((step, i) => <li key={i} className="py-2">
            <span className={step.ok ? "font-semibold" : "font-semibold text-alert"}>{TOOL_LABEL[step.tool] ?? step.tool}{step.ok ? "" : " (gagal)"}</span>
            <p className="break-words text-ink/60">{step.summary}</p></li>)}</ul></>}
      </Card>
      <Card className="min-w-0"><CardTitle title="Tugas terakhir" />
        <ul className="space-y-1">{runs.map(r => <li key={r.id}>
          <button onClick={() => setSelected(r.id)} aria-pressed={r.id === run.id} className={`w-full rounded-lg px-3 py-2 text-left text-sm ${r.id === run.id ? "bg-paper font-semibold" : "hover:bg-paper"}`}>
            <span className="line-clamp-2">{r.instruction}</span>
            <span className="text-xs text-ink/50">{new Date(r.created_at).toLocaleString("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
          </button></li>)}</ul>
      </Card>
    </div>}
  </div>;
}
