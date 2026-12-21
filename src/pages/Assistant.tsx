import { useState } from "react";
import { askAgent } from "../lib/api";
import { AgentReply } from "../lib/types";
import { Card, CardTitle } from "../components/ui";
const HINTS = ["Periksa produk yang berisiko habis", "Buat draft pengadaan untuk barang yang stoknya rendah", "Bandingkan supplier minyak goreng"];
interface Msg { q: string; r?: AgentReply }
export default function Assistant() {
  const [msgs, setMsgs] = useState<Msg[]>([]); const [text, setText] = useState(""); const [busy, setBusy] = useState(false);
  const last = [...msgs].reverse().find((m) => m.r)?.r;
  async function send(q: string) {
    if (!q.trim() || busy) return;
    setText(""); setBusy(true); setMsgs((m) => [...m, { q }]);
    const r = await askAgent(q);
    setMsgs((m) => m.map((x, i) => (i === m.length - 1 ? { ...x, r } : x))); setBusy(false);
  }
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-extrabold">Asisten AI</h1><p className="text-ink/60">Beri instruksi dengan bahasa sehari-hari. Mode demo: jawaban contoh, belum terhubung ke FastAPI dan OpenAI.</p></div>
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="flex min-h-[28rem] flex-col lg:col-span-2">
          <div className="flex-1 space-y-5">
            <p className="max-w-[90%] rounded-xl bg-paper p-3 text-sm">Halo! Saya StockPilot AI. Beri saya instruksi, dan saya akan memeriksa stok, menganalisis kebutuhan, atau menyiapkan draft PO. Keputusan akhir tetap di tangan Owner.</p>
            {msgs.map((m, i) => (<div key={i}>
              <p className="ml-auto w-fit max-w-[85%] rounded-xl bg-ink px-3 py-2 text-sm text-white">{m.q}</p>
              <p className="mt-2 max-w-[90%] rounded-xl bg-paper p-3 text-sm">{m.r ? m.r.answer : "Agen sedang bekerja…"}</p></div>))}
            {msgs.length === 0 && <div className="flex flex-wrap gap-2">{HINTS.map((h) => <button key={h} onClick={() => send(h)} className="rounded-full border border-line px-3 py-1.5 text-sm hover:border-teal">{h}</button>)}</div>}
          </div>
          <form onSubmit={(e) => { e.preventDefault(); send(text); }} className="mt-5 flex gap-2">
            <input value={text} onChange={(e) => setText(e.target.value)} aria-label="Instruksi untuk AI" placeholder="Tulis instruksi untuk StockPilot AI" className="flex-1 rounded-lg border border-line bg-paper px-3 py-2 text-sm" />
            <button disabled={busy} className="rounded-lg bg-teal px-4 py-2 font-semibold text-white disabled:opacity-50">Kirim</button>
          </form>
        </Card>
        <div className="space-y-4">
          <Card><CardTitle title="Rencana kerja agen" />
            {last ? <ol className="list-decimal space-y-1 pl-5 text-sm">{last.plan.map((s) => <li key={s}>{s}</li>)}</ol> : <p className="text-sm text-ink/55">Rencana muncul setelah Anda memberi instruksi.</p>}</Card>
          <section className="rounded-xl bg-ink p-5 text-white"><h2 className="font-bold">Log eksekusi tool</h2>
            {last ? <ul className="mt-3 space-y-1 font-mono text-xs text-signal">{last.tools.map((t) => <li key={t}>{t}</li>)}</ul> : <p className="mt-2 text-sm text-white/55">Belum ada tool yang dijalankan.</p>}</section>
        </div>
      </div>
    </div>
  );
}
