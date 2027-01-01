import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import AssistantAnswer, { Draft, Items, Run } from "../components/AssistantAnswer";
import { ButtonSpinner, confirmDialog } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { newId } from "../lib/id";

interface History { draft_enabled: boolean; runs: Run[] }
interface Conversation { id: string; title: string; updated: string; turns: Run[] }

const SUGGESTIONS = [
  { icon: "📦", label: "Stok menipis", prompt: "Stok apa yang menipis?" },
  { icon: "📈", label: "Ringkas penjualan", prompt: "Ringkas penjualan 30 hari terakhir." },
  { icon: "⏰", label: "Cek kedaluwarsa", prompt: "Ada batch yang mau kedaluwarsa?" },
  { icon: "🛒", label: "Rencana belanja", prompt: "Buat rencana pengadaan maksimal Rp500.000." },
];
// Riwayat terakhir disimpan di memori agar pindah menu tidak memuat dari nol.
let cache: { user: string; runs: Run[]; draftEnabled: boolean } | null = null;
const read = (key: string) => { try { return localStorage.getItem(key) ?? ""; } catch { return ""; } };
const write = (key: string, value: string) => {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key); } catch { /* penyimpanan ditolak browser */ }
};
// Backend membatasi satu tugas puluhan detik; yang lebih lama dari ini dianggap terputus.
const inProgress = (run: Run) => run.status === "running" && Date.now() - Date.parse(run.created_at) < 120000;
const conversationOf = (run: Run) => run.conversation_id ?? run.id;
const short = (text: string) => text.length > 42 ? text.slice(0, 42).trimEnd() + "…" : text;
const time = (value: string) => new Date(value).toLocaleString("id-ID", {
  timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const message = (error: unknown) => error instanceof Error ? error.message : "Tugas gagal dijalankan.";

// Satu percakapan = semua tugas dengan conversation_id yang sama, urut dari yang terlama.
function group(runs: Run[]): Conversation[] {
  const map = new Map<string, Run[]>();
  [...runs].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .forEach(run => map.set(conversationOf(run), [...(map.get(conversationOf(run)) ?? []), run]));
  return [...map].map(([id, turns]) => ({
    id, turns, updated: turns[turns.length - 1].created_at,
    title: turns.find(run => run.title && run.title !== run.instruction)?.title || turns[0].instruction,
  })).sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated));
}

const Spark = ({ className = "size-5" }: { className?: string }) =>
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16v5M16.5 18.5h5" /></svg>;
const Avatar = () => <div className="grid size-8 shrink-0 place-items-center rounded-full bg-teal text-white"><Spark className="size-4" /></div>;
const Bubble = ({ text }: { text: string }) =>
  <div className="flex justify-end"><p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-teal px-4 py-2.5 text-sm leading-6 text-white shadow-sm">{text}</p></div>;

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Dibuka dari HP lewat alamat IP (bukan HTTPS): pakai cara lama.
      const box = document.createElement("textarea");
      box.value = text; document.body.append(box); box.select();
      const ok = document.execCommand("copy");
      box.remove();
      if (!ok) return;
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  return <button type="button" onClick={() => void copy()} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-ink/55 hover:bg-teal/10 hover:text-teal">{copied ? "✓ Tersalin" : "⧉ Salin"}</button>;
}

function UserMessage({ text, disabled, onResend }: { text: string; disabled: boolean; onResend: (text: string) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft !== null) {
    return <form onSubmit={event => { event.preventDefault(); const value = draft.trim(); if (!value || disabled) return; setDraft(null); onResend(value); }}
      className="ml-auto w-full max-w-[85%] space-y-2 rounded-2xl border border-teal/50 bg-surface p-2">
      <textarea autoFocus rows={2} maxLength={1000} value={draft} onChange={e => setDraft(e.target.value)} onKeyDown={e => { if (e.key === "Escape") setDraft(null); }}
        aria-label="Edit pesan" className="w-full resize-none bg-transparent px-2 py-1 text-sm leading-6 outline-none [field-sizing:content]" />
      <div className="flex justify-end gap-2">
        <button type="button" onClick={() => setDraft(null)} className="min-h-9 rounded-lg px-3 text-xs font-semibold text-ink/60">Batal</button>
        <button disabled={disabled || !draft.trim()} className="min-h-9 rounded-lg bg-teal px-3 text-xs font-semibold text-white disabled:opacity-50">Kirim ulang</button>
      </div>
    </form>;
  }
  return <div className="space-y-1">
    <Bubble text={text} />
    <div className="flex justify-end gap-1">
      <button type="button" disabled={disabled} onClick={() => setDraft(text)} className="rounded-lg px-2 py-1 text-[11px] font-semibold text-ink/55 hover:bg-teal/10 hover:text-teal disabled:opacity-50">✎ Edit</button>
      <CopyButton text={text} />
    </div>
  </div>;
}

// Saran lanjutan mengikuti topik jawaban terakhir.
function followUps(run: Run): string[] {
  switch (run.result?.intent) {
    case "revenue": case "sales": return ["Penjualan hari ini", "Penjualan minggu ini", "Stok apa yang menipis?"];
    case "expiry": return ["Stok apa yang menipis?", "Ringkas penjualan 30 hari terakhir."];
    case "planning": return ["Barang mana yang harus dibeli duluan?", "Ada batch yang mau kedaluwarsa?"];
    case "chat": return ["Stok apa yang menipis?", "Penjualan hari ini"];
    default: return ["Barang mana yang harus dibeli duluan?", "Buat rencana pengadaan maksimal Rp500.000.", "Ada batch yang mau kedaluwarsa?"];
  }
}

export default function Assistant() {
  const { user } = useAuth();
  if (!user || (user.role !== "Owner" && user.role !== "Admin")) {
    return <p role="alert">Asisten tersedia untuk Owner dan Admin.</p>;
  }
  return <AgentWorkspace key={user.id + ":" + user.role} userId={user.id} />;
}

function AgentWorkspace({ userId }: { userId: string }) {
  const saved = cache?.user === userId ? cache : null;
  const draftKey = (id: string) => `stokie:${userId}:draft:${id || "baru"}`;
  const selectedKey = `stokie:${userId}:selected`;
  const [runs, setRuns] = useState<Run[]>(saved?.runs ?? []);
  const [loading, setLoading] = useState(true);
  const [selected, setSelectedState] = useState(() => read(selectedKey));
  const [draftEnabled, setDraftEnabled] = useState(saved?.draftEnabled ?? false);
  const [text, setTextState] = useState(() => read(draftKey(read(selectedKey))));
  const [reload, setReload] = useState(0);
  const [pending, setPending] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [usage, setUsage] = useState<{ used: number; limit: number; resets_at: string } | null>(null);
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menu, setMenu] = useState("");
  const [editing, setEditing] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const active = useRef<AbortController | null>(null);
  const requestId = useRef("");
  const [replacing, setReplacing] = useState("");
  const historyVersion = useRef(0);
  const bottom = useRef<HTMLDivElement>(null);

  const textRef = useRef(text);
  textRef.current = text;
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  function setText(value: string) {
    setTextState(value);
    write(draftKey(selectedRef.current), value);
  }
  // Pindah percakapan sekaligus memuat ketikan yang belum terkirim di sana.
  function setSelected(id: string) {
    selectedRef.current = id;
    setSelectedState(id);
    setTextState(read(draftKey(id)));
    write(selectedKey, id);
  }

  const conversations = group(runs);
  const current = conversations.find(item => item.id === selected);
  const waiting = runs.some(inProgress);
  const answering = !!current?.turns.some(inProgress);
  const visible = conversations.filter(item => item.title.toLowerCase().includes(search.trim().toLowerCase()));

  useEffect(() => {
    const controller = new AbortController();
    const version = historyVersion.current;
    void (async () => {
      const data = await accountRequest<History>("/agent/runs?limit=100", { signal: controller.signal });
      setDraftEnabled(data.draft_enabled);
      if (!supabase) throw new Error("Koneksi Supabase belum tersedia.");
      const { data: metadata, error } = await supabase.from("agent_run_metadata").select("run_id,title,archived_at");
      if (error) throw new Error("Nama riwayat tidak dapat dimuat. Periksa akses tabel agent_run_metadata.");
      if (controller.signal.aborted || version !== historyVersion.current) return;
      const byId = new Map((metadata ?? []).map(item => [item.run_id, item]));
      setRuns(previous => data.runs.filter(item => byId.get(item.id)?.archived_at == null)
        .map(item => ({ ...item, title: byId.get(item.id)?.title ?? item.title ?? null,
          drafts: previous.find(row => row.id === item.id)?.drafts ?? item.drafts })));
    })().catch(error => { if (!controller.signal.aborted) setError(message(error)); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [reload]);
  // Pesan yang dikirim sebelum tab ditutup tetap diproses backend; tunggu hasilnya di sini.
  useEffect(() => {
    if (!waiting || pending) return;
    const timer = window.setTimeout(() => setReload(n => n + 1), 3000);
    return () => clearTimeout(timer);
  }, [waiting, pending, runs, reload]);
  useEffect(() => { if (!loading) cache = { user: userId, runs, draftEnabled }; }, [loading, runs, draftEnabled, userId]);
  useEffect(() => {
    if (loading || pending || error) return;
    // Percakapan baru yang sedang diproses saat tab ditutup dibuka lagi otomatis.
    const running = !selected && !read(draftKey("")) ? runs.find(inProgress) : undefined;
    if (running) setSelected(conversationOf(running));
    else if (selected && !runs.some(run => conversationOf(run) === selected)) setSelected("");
  }, [loading]);
  // Status draft hanya ada di detail tugas.
  useEffect(() => {
    if (loading || !selected) return;
    const controller = new AbortController();
    runs.filter(run => conversationOf(run) === selected && run.result?.suggestions.length).forEach(run => {
      void accountRequest<Run>("/agent/runs/" + run.id, { signal: controller.signal })
        .then(detail => { if (!controller.signal.aborted) saveRun({ ...detail, title: run.title }); })
        .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    });
    return () => controller.abort();
  }, [selected, loading]);
  // Diperbarui setiap selesai mengirim. Gagal membaca cukup menyembunyikan indikator.
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    void accountRequest<typeof usage>("/agent/usage", { signal: controller.signal })
      .then(data => { if (!controller.signal.aborted) setUsage(data); })
      .catch(() => { if (!controller.signal.aborted) setUsage(null); });
    return () => controller.abort();
  }, [busy]);
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [selected, current?.turns.length, pending]);

  async function perform(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return false;
    const controller = new AbortController();
    active.current = controller;
    setBusy(label);
    setError("");
    try {
      await task(controller.signal);
      return true;
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
      return false;
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy("");
    }
  }

  function saveRun(update: Run) {
    historyVersion.current++;
    setRuns(items => [...items.filter(item => item.id !== update.id),
      { ...update, title: update.title ?? items.find(item => item.id === update.id)?.title }]);
  }

  function open(id: string) {
    setSelected(id); setSidebarOpen(false); setMenu(""); setError("");
  }

  // Menghentikan jawaban: putus permintaan lalu arsipkan tugasnya agar tidak muncul lagi.
  function stop() {
    const id = requestId.current;
    if (!id) return;
    const typed = pending;
    requestId.current = "";
    active.current?.abort();
    active.current = null;
    setPending(""); setBusy(""); setReplacing("");
    if (!textRef.current) setText(typed);
    const archive = () => accountRequest("/agent/runs/" + id, { method: "DELETE" });
    void archive().catch(() => new Promise(done => window.setTimeout(done, 1500)).then(archive))
      .catch(() => setError("Jawaban dihentikan, tetapi mungkin masih tersimpan di riwayat.")).finally(() => setReload(n => n + 1));
  }

  async function send(instruction: string, items?: Items, source?: Run, keepInput = false, replace = "") {
    if (active.current || answering || loading || !instruction) return;
    const runId = newId();
    requestId.current = runId;
    setReplacing(replace);
    setPending(instruction);
    // Kirim ulang dan tombol saran tidak menghapus ketikan yang belum terkirim.
    if (!keepInput) setText("");
    const ok = await perform("Sedang menjawab", async signal => {
      const result = await accountRequest<Run>("/agent/runs", {
        method: "POST", signal, body: JSON.stringify({
          instruction,
          request_id: runId,
          ...(replace ? { replace_run_id: replace } : {}),
          ...(selected ? { conversation_id: selected } : {}),
          ...(items?.length ? { items, ...(source?.result?.budget ? { budget: source.result.budget } : {}) } : {}),
        }),
      }, 75000);
      if (signal.aborted) return;
      if (replace && result.status === "completed") {
        const old = runs.find(run => run.id === replace);
        setRuns(items => items.filter(run => !old || conversationOf(run) !== conversationOf(old)
          || Date.parse(run.created_at) < Date.parse(old.created_at)));
      }
      saveRun({ ...result, title: result.title ?? null });
      const id = conversationOf(result);
      if (id !== selectedRef.current) {
        // Ketikan berikutnya ikut pindah ke percakapan yang baru terbentuk.
        const typed = textRef.current;
        write(draftKey(selectedRef.current), "");
        write(draftKey(id), typed);
        setSelected(id);
      }
    });
    if (requestId.current !== runId) return; // sudah dihentikan pengguna
    requestId.current = "";
    setPending(""); setReplacing("");
    if (!ok && !items && !textRef.current) setText(instruction);
  }

  async function confirmDraft(run: Run, supplier: string) {
    await perform("Memvalidasi ulang dan menyimpan draft", async signal => {
      const draft = await accountRequest<Draft>("/agent/runs/" + run.id + "/draft", {
        method: "POST", body: JSON.stringify({ supplier_id: supplier, action_id: run.id, confirm: true }), signal,
      }, 35000);
      saveRun({ ...run, status: "waiting_approval", drafts: [...run.drafts.filter(item => item.id !== draft.id), draft] });
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void send(text.trim());
  }

  function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Di HP, Enter membuat baris baru; kirim lewat tombol.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    void send(text.trim());
  }

  function newChat() {
    if (busy) return;
    setSelected(""); setError(""); setSidebarOpen(false); setMenu("");
  }

  async function rename(item: Conversation) {
    const title = editTitle.trim();
    if (!title) return;
    await perform("Menyimpan nama percakapan", async () => {
      if (!supabase) throw new Error("Koneksi Supabase belum tersedia.");
      const { error } = await supabase.from("agent_run_metadata").upsert({ run_id: item.turns[0].id, title }, { onConflict: "run_id" });
      if (error) throw new Error("Nama riwayat gagal disimpan.");
      historyVersion.current++;
      setRuns(items => items.map(row => conversationOf(row) === item.id ? { ...row, title } : row));
      setEditing(""); setMenu("");
    });
  }

  async function remove(item: Conversation) {
    if (!await confirmDialog(`Hapus percakapan “${short(item.title)}”?`)) return;
    await perform("Menghapus percakapan", async () => {
      if (!supabase) throw new Error("Koneksi Supabase belum tersedia.");
      const archived_at = new Date().toISOString();
      const { error } = await supabase.from("agent_run_metadata")
        .upsert(item.turns.map(run => ({ run_id: run.id, archived_at })), { onConflict: "run_id" });
      if (error) throw new Error("Percakapan gagal dihapus.");
      historyVersion.current++;
      setRuns(items => items.filter(row => conversationOf(row) !== item.id));
      write(draftKey(item.id), "");
      if (selected === item.id) setSelected("");
      setMenu("");
    });
  }

  const empty = !current && !pending;
  const remaining = usage ? Math.max(0, usage.limit - usage.used) : 0;
  const percent = usage ? Math.round(remaining / usage.limit * 100) : 0;

  return <section className="relative flex h-full min-h-0 overflow-hidden bg-surface/60 md:rounded-2xl md:border md:border-line md:shadow-lg md:shadow-ink/5">
    {sidebarOpen && <button type="button" aria-label="Tutup riwayat" onClick={() => setSidebarOpen(false)} className="absolute inset-0 z-10 bg-ink/40 md:hidden" />}
    <aside className={`${sidebarOpen ? "flex" : "hidden"} absolute inset-y-0 left-0 z-20 w-[min(19rem,85%)] flex-col border-r border-line bg-surface shadow-2xl md:static md:flex md:w-64 md:shrink-0 md:shadow-none lg:w-72`}>
      <div className="space-y-2 p-3">
        <button type="button" disabled={!!busy} onClick={newChat} className="flex min-h-11 w-full items-center justify-center gap-2 rounded-xl bg-teal text-sm font-semibold text-white disabled:opacity-50">+ Percakapan baru</button>
        <input value={search} onChange={e => setSearch(e.target.value)} aria-label="Cari percakapan" placeholder="Cari percakapan…" className="w-full rounded-xl border border-line bg-paper/60 px-3 py-2.5 text-sm outline-none focus:border-teal" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2">
        {!visible.length ? <p className="px-2 py-4 text-sm text-ink/50">{loading ? "Memuat riwayat…" : search ? "Tidak ditemukan." : "Belum ada percakapan."}</p> : <ul className="space-y-1">{visible.map(item => <li key={item.id} className={`rounded-xl ${item.id === selected ? "bg-teal/12" : "hover:bg-paper/60"}`}>
          <div className="flex items-center">
            <button type="button" disabled={!!busy} onClick={() => open(item.id)} aria-current={item.id === selected ? "page" : undefined} className="min-w-0 flex-1 px-3 py-2.5 text-left">
              <span className="block truncate text-sm font-medium">{item.title}</span>
              <span className="block text-xs text-ink/50">{time(item.updated)} · {item.turns.length} pesan</span>
            </button>
            <button type="button" disabled={!!busy} onClick={() => { setMenu(id => id === item.id ? "" : item.id); setEditing(""); }} aria-label={`Opsi percakapan ${item.title}`} aria-expanded={menu === item.id} className="mr-1 grid size-9 shrink-0 place-items-center rounded-lg text-ink/55 hover:bg-paper">⋯</button>
          </div>
          {menu === item.id && (editing === item.id
            ? <form onSubmit={event => { event.preventDefault(); void rename(item); }} className="flex gap-1 px-2 pb-2">
              <input autoFocus maxLength={80} value={editTitle} onChange={e => setEditTitle(e.target.value)} aria-label="Nama percakapan" className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />
              <button disabled={!editTitle.trim()} className="rounded-lg bg-teal px-3 text-xs font-semibold text-white disabled:opacity-50">Simpan</button>
            </form>
            : <div className="flex gap-1 px-2 pb-2">
              <button type="button" onClick={() => { setEditTitle(item.title.slice(0, 80)); setEditing(item.id); }} className="min-h-9 flex-1 rounded-lg border border-line bg-surface text-xs font-semibold">Ganti nama</button>
              <button type="button" onClick={() => void remove(item)} className="min-h-9 flex-1 rounded-lg border border-alert/30 bg-surface text-xs font-semibold text-alert">Hapus</button>
            </div>)}
        </li>)}</ul>}
      </div>
    </aside>

    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface/90 px-3 sm:px-4">
        <button type="button" onClick={() => setSidebarOpen(true)} aria-label="Buka riwayat" className="grid size-10 shrink-0 place-items-center rounded-xl border border-line md:hidden">
          <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6L3 9M3 4v5h5" /></svg>
        </button>
        <div className="min-w-0 flex-1"><h1 className="truncate text-sm font-bold">{current?.title ?? "Stokie"}</h1><p className="truncate text-xs text-ink/55">{busy || "Stok, penjualan, batch, dan pengadaan"}</p></div>
        <button type="button" disabled={!!busy} onClick={newChat} aria-label="Percakapan baru" className="grid size-10 shrink-0 place-items-center rounded-xl bg-teal text-xl leading-none text-white disabled:opacity-50 md:hidden">+</button>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6">
        {empty ? <div className="mx-auto flex min-h-full max-w-xl flex-col items-center justify-center text-center">
          <div className="mb-4 grid size-14 place-items-center rounded-2xl bg-teal text-white shadow-lg shadow-teal/25"><Spark className="size-7" /></div>
          <h2 className="text-xl font-extrabold tracking-tight sm:text-2xl">Mau cek apa hari ini?</h2>
          <p className="mt-2 text-sm text-ink/60">Tulis pertanyaan atau pilih salah satu di bawah.</p>
          <div className="mt-5 grid w-full grid-cols-2 gap-2">{SUGGESTIONS.map(item => <button type="button" key={item.label} disabled={!!busy} onClick={() => void send(item.prompt)} className="rounded-2xl border border-line bg-surface p-3 text-left text-sm font-semibold shadow-sm hover:border-teal disabled:opacity-50">
            <span aria-hidden="true" className="mb-1 block text-xl">{item.icon}</span>{item.label}
          </button>)}</div>
        </div> : <div className="mx-auto max-w-3xl space-y-5">
          {(replacing && current ? current.turns.slice(0, current.turns.findIndex(run => run.id === replacing)) : current?.turns)?.filter(run => !pending || !inProgress(run)).map(run => <div key={run.id} className="space-y-3">
            <UserMessage text={run.instruction} disabled={!!busy || answering || loading}
              onResend={value => void send(value, undefined, undefined, true, run.id)} />
            <div className="flex items-start gap-2 sm:gap-3">
              <Avatar />
              <div className="min-w-0 flex-1 space-y-2">
                <div className={`inline-block max-w-full whitespace-pre-wrap break-words rounded-2xl rounded-tl-md border bg-surface px-4 py-2.5 text-sm leading-6 shadow-sm ${run.status === "failed" ? "border-alert/40" : "border-line"}`}>{inProgress(run) ? <span role="status" aria-label="Sedang menjawab" className="animate-pulse">Stokie lagi mikir…</span>
                  : run.answer || (run.status === "running" ? "Jawaban terputus. Silakan kirim lagi." : "Hasil belum tersedia.")}</div>
                <AssistantAnswer run={run} busy={!!busy} draftEnabled={draftEnabled} onConfirm={confirmDraft} onInvalid={setError}
                  onPreview={(source, items) => void send("Siapkan preview dari jumlah yang saya pilih.", items, source)} />
                <div className="flex items-center gap-2"><p className="text-[11px] text-ink/45">{time(run.created_at)}</p>{run.answer && <CopyButton text={run.answer} />}</div>
                {run.id === current?.turns[current.turns.length - 1].id && !inProgress(run) && !pending && <div className="flex flex-wrap gap-2">
                  {followUps(run).map(prompt => <button type="button" key={prompt} disabled={!!busy} onClick={() => void send(prompt, undefined, undefined, true)}
                    className="rounded-full border border-teal/40 bg-surface px-3 py-1.5 text-xs font-semibold text-teal hover:bg-teal/10 disabled:opacity-50">{prompt}</button>)}
                </div>}
              </div>
            </div>
          </div>)}
          {pending && <>
            <Bubble text={pending} />
            <div className="flex items-center gap-2 sm:gap-3"><Avatar /><div role="status" aria-label="Sedang menjawab" className="flex gap-1 rounded-2xl border border-line bg-surface px-4 py-3">{[0, 150, 300].map(delay => <span key={delay} style={{ animationDelay: delay + "ms" }} className="size-2 animate-bounce rounded-full bg-teal/60" />)}</div></div>
          </>}
        </div>}
        <div ref={bottom} />
      </div>

      <footer className="shrink-0 border-t border-line bg-surface/90 px-3 py-2 sm:px-6 sm:py-3">
        {usage && <div className="mx-auto mb-2 max-w-3xl px-1">
          <div className="flex justify-between gap-3 text-xs text-ink/60"><span>Sisa AI hari ini: <strong>{percent}%</strong> (±{remaining} pesan)</span><span>Reset {time(usage.resets_at)}</span></div>
          <div role="progressbar" aria-label="Sisa jatah AI" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-1 h-1.5 overflow-hidden rounded-full bg-ink/10">
            <div style={{ width: percent + "%" }} className={`h-full rounded-full transition-all ${percent > 50 ? "bg-teal" : percent > 20 ? "bg-signal" : "bg-alert"}`} />
          </div>
        </div>}
        {error && <p role="alert" className="mx-auto max-w-3xl">{error}</p>}
        <form onSubmit={submit} className="mx-auto flex max-w-3xl items-end gap-2 rounded-3xl border border-line bg-paper/60 p-1.5 focus-within:border-teal/60 focus-within:bg-surface">
          <textarea rows={1} maxLength={1000} value={text} onChange={e => setText(e.target.value)} onKeyDown={submitOnEnter} aria-label="Pesan untuk Stokie" placeholder="Tulis pesan ke Stokie…"
            className="max-h-32 min-h-10 min-w-0 flex-1 resize-none bg-transparent px-3 py-2 text-sm leading-6 outline-none [field-sizing:content] placeholder:text-ink/45" />
          {/* Fokus tetap di kolom tulis, agar tombol tidak bergeser saat navigasi bawah muncul lagi. */}
          {pending ? <button type="button" onClick={stop} aria-label="Hentikan jawaban" className="grid size-10 shrink-0 place-items-center rounded-full bg-alert text-white"><span className="size-3.5 rounded-sm bg-current" /></button>
          : <button type="submit" onMouseDown={e => e.preventDefault()} disabled={!!busy || answering || loading || !text.trim()} aria-label="Kirim pesan" className="grid size-10 shrink-0 place-items-center rounded-full bg-teal text-white disabled:opacity-40">
            {busy ? <ButtonSpinner /> : <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>}
          </button>}
        </form>
        <p className="mt-1 hidden text-center text-[11px] text-ink/45 md:block">Enter untuk kirim · Shift + Enter baris baru · Draft hanya disimpan setelah Anda konfirmasi</p>
      </footer>
    </div>
  </section>;
}