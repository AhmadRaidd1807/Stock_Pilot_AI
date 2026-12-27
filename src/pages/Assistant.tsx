import { FormEvent, KeyboardEvent, ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, ButtonSpinner } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";

interface Run {
  id: string; instruction: string; mode: "llm" | "simulasi"; created_at: string; answer: string | null;
  status: "running" | "waiting_approval" | "completed" | "failed";
  plan: string[]; steps: { tool: string; summary: string; ok: boolean }[];
}
interface Conversation { id: string; title: string; created_at: string }
interface SavedState { activeId: string; items: Conversation[]; runMap: Record<string, string> }
const STORAGE = "stockpilot-ai-conversations";
const UI_STATE = "stockpilot-ai-sidebar";

const STATUS: Record<Run["status"], { label: string; tone: "ok" | "warn" | "bad" | "mute" }> = {
  running: { label: "Berjalan", tone: "mute" },
  waiting_approval: { label: "Menunggu persetujuan", tone: "warn" },
  completed: { label: "Selesai", tone: "ok" },
  failed: { label: "Gagal", tone: "bad" },
};
const TOOL_LABEL: Record<string, string> = {
  make_plan: "Menyusun rencana",
  get_inventory_status: "Membaca stok",
  get_sales_history: "Membaca penjualan",
  calculate_reorder_recommendation: "Menghitung kebutuhan",
  create_purchase_order_draft: "Membuat draft PO",
};
const SUGGESTIONS = [
  "Periksa barang yang berisiko habis dalam 7 hari",
  "Buat draft pengadaan untuk barang yang stoknya rendah",
  "Ringkaskan kondisi stok dan penjualan 30 hari terakhir",
  "Barang apa saja yang stoknya di bawah minimum?",
];
const COMPOSER_CHIPS = [
  { label: "Cek stok menipis", prompt: SUGGESTIONS[0] },
  { label: "Buat draft pengadaan", prompt: SUGGESTIONS[1] },
  { label: "Ringkasan 30 hari", prompt: SUGGESTIONS[2] },
];
const stamp = (value: string) => new Date(value).toLocaleString("id-ID", {
  day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});
const titleOf = (text: string) => text.length > 46 ? text.slice(0, 46).trimEnd() + "…" : text;
const uid = () => (typeof crypto !== "undefined" && "randomUUID" in crypto) ? crypto.randomUUID() : String(Date.now());

function readState(): SavedState | null {
  try {
    const raw = localStorage.getItem(STORAGE);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedState;
    if (!parsed || !Array.isArray(parsed.items) || typeof parsed.runMap !== "object") return null;
    return parsed;
  } catch { return null; }
}

const Sparkle = ({ className = "size-5" }: { className?: string }) => (
  <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" />
  </svg>
);
const Plus = () => (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
);
const PanelToggle = ({ open }: { open: boolean }) => (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 5h18v14H3zM9 5v14" />
    {open ? <path d="M13 10l-2 2 2 2" /> : <path d="M11 10l2 2-2 2" />}
  </svg>
);
const SendIcon = () => (
  <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>
);
const ChatIcon = () => (
  <svg viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M20 15a3 3 0 0 1-3 3H8l-4 3V6a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3z" /></svg>
);

function Inline({ text }: { text: string }) {
  return <>{text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, i) =>
    part.startsWith("**") && part.endsWith("**") ? <strong key={i}>{part.slice(2, -2)}</strong> :
    part.startsWith("`") && part.endsWith("`") ? <code key={i} className="rounded bg-ink/10 px-1 py-0.5 text-xs">{part.slice(1, -1)}</code> :
    part)}</>;
}

function AnswerText({ text }: { text: string }) {
  const lines = text.split(/\r?\n/);
  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }

    if (line.startsWith("|") && i + 1 < lines.length && lines[i + 1].trim().startsWith("|")) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        const cells = lines[i].trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map(c => c.trim());
        if (!cells.every(c => /^:?-{2,}:?$/.test(c))) rows.push(cells);
        i++;
      }
      const [head, ...body] = rows;
      blocks.push(<div key={`t${i}`} className="my-3 overflow-x-auto rounded-lg border border-line/70">
        <table className="w-full border-collapse text-xs">
          {head && <thead className="bg-ink/5"><tr>{head.map((cell, ci) => <th key={ci} className="px-2.5 py-2 text-left font-bold"><Inline text={cell} /></th>)}</tr></thead>}
          <tbody>{body.map((row, ri) => <tr key={ri} className="border-t border-line/60">{row.map((cell, ci) => <td key={ci} className="px-2.5 py-2"><Inline text={cell} /></td>)}</tr>)}</tbody>
        </table>
      </div>);
      continue;
    }
    if (/^#{1,3}\s/.test(line)) {
      blocks.push(<p key={`h${i}`} className="mt-2 text-sm font-bold"><Inline text={line.replace(/^#{1,3}\s/, "")} /></p>);
      i++; continue;
    }
    if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^[-*]\s+/, "")); i++; }
      blocks.push(<ul key={`u${i}`} className="my-2 list-disc space-y-1 pl-5">{items.map((item, ii) => <li key={ii}><Inline text={item} /></li>)}</ul>);
      continue;
    }
    if (/^\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) { items.push(lines[i].trim().replace(/^\d+\.\s+/, "")); i++; }
      blocks.push(<ol key={`o${i}`} className="my-2 list-decimal space-y-1 pl-5">{items.map((item, ii) => <li key={ii}><Inline text={item} /></li>)}</ol>);
      continue;
    }
    const para = [line];
    i++;
    while (i < lines.length && lines[i].trim() && !/^([|#]|[-*]\s+|\d+\.\s+)/.test(lines[i].trim())) { para.push(lines[i].trim()); i++; }
    blocks.push(<p key={`p${i}`} className="my-1.5 first:mt-0 last:mb-0"><Inline text={para.join(" ")} /></p>);
  }
  return <>{blocks}</>;
}

function quickLinks(run: Run) {
  const text = (run.answer || "") + " " + run.instruction;
  const links: { to: string; label: string }[] = [];
  if (run.status === "waiting_approval") links.push({ to: "/persetujuan", label: "Tinjau draft PO" });
  if (/stok|persediaan|barang|habis|minimum/.test(text)) links.push({ to: "/persediaan", label: "Lihat persediaan" });
  if (/penjualan|terjual/.test(text)) links.push({ to: "/penjualan", label: "Lihat penjualan" });
  if (links.length < 2) links.push({ to: "/laporan", label: "Buka laporan" });
  return links.slice(0, 3);
}

export default function Assistant() {
  const { user } = useAuth();
  const [runs, setRuns] = useState<Run[]>([]);
  const [mode, setMode] = useState<string | null>("llm");
  const [state, setState] = useState<SavedState>(() => readState() ?? { activeId: "", items: [], runMap: {} });
  const [sidebarOpen, setSidebarOpen] = useState(() => {
    try { return localStorage.getItem(UI_STATE) !== "closed"; } catch { return true; }
  });
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState("");
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);

  const persist = useCallback((value: SavedState) => {
    setState(value);
    try { localStorage.setItem(STORAGE, JSON.stringify(value)); } catch { /* abaikan */ }
  }, []);
  const toggleSidebar = () => setSidebarOpen(prev => {
    const next = !prev;
    try { localStorage.setItem(UI_STATE, next ? "open" : "closed"); } catch { /* abaikan */ }
    return next;
  });

  const load = useCallback(async () => {
    try {
      const data = await accountRequest<{ mode: string | null; runs: Run[] }>("/agent/runs");
      setMode(data.mode);
      setRuns(data.runs);
      setState(prev => {
        const saved = prev.items.length ? prev : readState();
        const base: SavedState = saved ?? { activeId: "", items: [], runMap: {} };
        const runMap = { ...base.runMap };
        const items = base.items.map(c => ({ ...c }));
        let activeId = base.activeId;
        const oldest = [...data.runs].reverse()[0];
        if (!items.length) {
          const id = uid();
          items.push({ id, title: oldest ? titleOf(oldest.instruction) : "Percakapan baru", created_at: oldest?.created_at ?? new Date().toISOString() });
          activeId = id;
        }
        if (!items.some(c => c.id === activeId)) activeId = items[0].id;
        for (const run of [...data.runs].reverse()) {
          if (!runMap[run.id]) runMap[run.id] = activeId;
        }
        const next = { activeId, items, runMap };
        try { localStorage.setItem(STORAGE, JSON.stringify(next)); } catch { /* abaikan */ }
        return next;
      });
    } catch (e) { setError(e instanceof Error ? e.message : "Riwayat percakapan gagal dimuat."); }
  }, []);
  useEffect(() => { void load(); }, [load]);

  const activeRuns = useMemo(() => runs.filter(r => state.runMap[r.id] === state.activeId).reverse(), [runs, state.activeId, state.runMap]);
  const conversations = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const r of runs) { const cid = state.runMap[r.id]; if (cid) counts[cid] = (counts[cid] ?? 0) + 1; }
    return state.items
      .filter(c => counts[c.id] || c.id === state.activeId)
      .map(c => ({ ...c, count: counts[c.id] ?? 0, last: runs.find(r => state.runMap[r.id] === c.id)?.created_at ?? c.created_at }))
      .sort((a, b) => b.last.localeCompare(a.last));
  }, [runs, state.items, state.runMap, state.activeId]);
  const filtered = useMemo(() => conversations.filter(c => c.title.toLowerCase().includes(search.trim().toLowerCase())), [conversations, search]);

  useEffect(() => {
    if (!selected && !busy) bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [activeRuns.length, busy, pending, selected, state.activeId]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 128) + "px";
  }, [text, sidebarOpen]);

  function newConversation() {
    const conv: Conversation = { id: uid(), title: "Percakapan baru", created_at: new Date().toISOString() };
    persist({ ...state, activeId: conv.id, items: [conv, ...state.items].slice(0, 30) });
    setSelected("");
    setText("");
    setError("");
    inputRef.current?.focus();
    if (window.innerWidth < 1024) setSidebarOpen(false);
  }
  function selectConversation(id: string) {
    persist({ ...state, activeId: id });
    setSelected("");
    setError("");
    if (window.innerWidth < 1024) setSidebarOpen(false);
  }
  function deleteConversation(id: string) {
    const runMap = { ...state.runMap };
    for (const key of Object.keys(runMap)) if (runMap[key] === id) delete runMap[key];
    const items = state.items.filter(c => c.id !== id);
    const activeId = state.activeId === id ? (items[0]?.id ?? uid()) : state.activeId;
    if (!items.some(c => c.id === activeId)) items.unshift({ id: activeId, title: "Percakapan baru", created_at: new Date().toISOString() });
    persist({ activeId, items, runMap });
    setSelected("");
  }

  async function send(instruction: string) {
    const clean = instruction.trim();
    if (clean.length < 3 || busyRef.current) return;
    busyRef.current = true;
    let activeId = state.activeId;
    if (!activeId || !state.items.some(c => c.id === activeId)) {
      activeId = uid();
      persist({ ...state, activeId, items: [{ id: activeId, title: titleOf(clean), created_at: new Date().toISOString() }, ...state.items] });
    }
    setBusy(true);
    setPending(clean);
    setText("");
    setError("");
    setSelected("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    inputRef.current?.focus();
    try {
      const run = await accountRequest<Run>("/agent/runs", { method: "POST", body: JSON.stringify({ instruction: clean }) }, 180000);
      setRuns(list => [run, ...list].slice(0, 30));
      setState(prev => {
        const active = prev.items.find(c => c.id === prev.activeId);
        const items = active && (active.title === "Percakapan baru" || !active.title)
          ? prev.items.map(c => c.id === active.id ? { ...c, title: titleOf(clean) } : c)
          : prev.items;
        const next = { ...prev, items, runMap: { ...prev.runMap, [run.id]: activeId } };
        try { localStorage.setItem(STORAGE, JSON.stringify(next)); } catch { /* abaikan */ }
        return next;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Tugas gagal dijalankan.");
      await load();
    } finally { setPending(""); setBusy(false); busyRef.current = false; inputRef.current?.focus(); }
  }
  function submit(event: FormEvent) { event.preventDefault(); void send(text); }
  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void send(text); }
  }
  function focusRun(id: string) {
    setSelected(id);
    document.getElementById(`chat-${id}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  const modeLabel = mode === "llm" ? "AI aktif" : mode === "simulasi" ? "Mode simulasi" : "Belum dikonfigurasi";
  const modeTone = mode === "llm" ? "ok" : mode === "simulasi" ? "warn" : "bad";

  return <div className="reveal flex h-[calc(100dvh-8.5rem)] min-h-[560px] overflow-hidden rounded-2xl border border-line/70 bg-surface-soft shadow-lg shadow-ink/5 dark:border-line dark:bg-surface/90">
    {/* Sidebar percakapan dinamis */}
    <aside aria-label="Daftar percakapan Asisten AI"
      className={`hidden shrink-0 overflow-hidden border-r border-line/70 bg-[#f4f6f1] transition-[width,opacity] duration-300 ease-out dark:bg-[#1a2622] lg:block ${sidebarOpen ? "w-68 opacity-100" : "w-0 border-r-0 opacity-0"}`}>
      <div className="flex h-full w-68 flex-col p-3">
        <div className="flex items-center gap-2">
          <button type="button" onClick={newConversation}
            className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-teal px-3 py-2.5 text-xs font-bold text-white shadow-sm transition hover:opacity-90 active:scale-[.98]">
            <Plus /> Percakapan baru
          </button>
          <button type="button" onClick={toggleSidebar} aria-label="Tutup sidebar percakapan" title="Tutup sidebar"
            className="grid size-9 shrink-0 place-items-center rounded-xl border border-line/80 bg-surface/80 text-ink/65 transition hover:border-teal hover:text-teal">
            <PanelToggle open />
          </button>
        </div>
        <label className="relative mt-3 block">
          <span className="sr-only">Cari percakapan</span>
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-2.5 size-3.5 text-ink/45" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
          </svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari percakapan…"
            className="w-full rounded-xl border border-line/80 bg-surface/90 py-2 pl-8 pr-3 text-xs outline-none transition placeholder:text-ink/45 focus:border-teal" />
        </label>
        <p className="mt-4 mb-1.5 px-1 text-[11px] font-bold uppercase tracking-wide text-ink/50">Riwayat · {conversations.length}</p>
        <div className="flex-1 space-y-1 overflow-y-auto pr-0.5">
          {!filtered.length && <p className="px-2 py-3 text-xs text-ink/50">Belum ada percakapan yang cocok.</p>}
          {filtered.map(conv => (
            <div key={conv.id} className={`group flex items-center gap-1 rounded-xl px-2 py-2 transition ${conv.id === state.activeId ? "bg-teal/12 text-teal" : "hover:bg-surface/80 dark:hover:bg-white/5"}`}>
              <button type="button" onClick={() => selectConversation(conv.id)} className="flex min-w-0 flex-1 items-start gap-2 text-left">
                <ChatIcon />
                <span className="min-w-0 flex-1">
                  <span className={`block truncate text-xs ${conv.id === state.activeId ? "font-bold" : "font-semibold"}`}>{conv.title}</span>
                  <span className="mt-0.5 block text-[10px] text-ink/50">{stamp(conv.last)}{conv.count > 0 ? ` · ${conv.count} pesan` : ""}</span>
                </span>
              </button>
              <button type="button" onClick={() => deleteConversation(conv.id)} aria-label={`Hapus percakapan ${conv.title}`} title="Hapus dari daftar"
                className="grid size-6 shrink-0 place-items-center rounded-lg text-ink/40 opacity-0 transition hover:bg-alert/10 hover:text-alert group-hover:opacity-100 focus:opacity-100">
                <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>
          ))}
        </div>
        <div className="mt-2 rounded-xl border border-line/70 bg-surface/70 p-3 text-[11px] leading-relaxed text-ink/60 dark:bg-white/5">
          <p className="font-bold text-ink">Persetujuan Owner</p>
          <p className="mt-0.5">Asisten hanya membuat draft PO. Pesanan baru jadi setelah disetujui Owner.</p>
        </div>
      </div>
    </aside>

    {/* Area percakapan utama */}
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line/70 bg-surface/90 px-4 py-3 dark:bg-surface">
        <button type="button" onClick={toggleSidebar} aria-label={sidebarOpen ? "Tutup sidebar percakapan" : "Buka sidebar percakapan"}
          title={sidebarOpen ? "Tutup sidebar" : "Buka sidebar"}
          className="grid size-9 shrink-0 place-items-center rounded-xl border border-line/80 bg-surface text-ink/70 transition hover:border-teal hover:text-teal hidden lg:grid">
          <PanelToggle open={sidebarOpen} />
        </button>
        <button type="button" onClick={newConversation} aria-label="Percakapan baru" title="Percakapan baru"
          className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal text-white transition hover:opacity-90 lg:hidden">
          <Plus />
        </button>
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal/12 text-teal"><Sparkle /></span>
        <div className="min-w-0">
          <p className="truncate text-sm font-bold">Asisten AI</p>
          <p className="truncate text-xs text-ink/55">Beri tugas soal stok · draft menunggu persetujuan Owner</p>
        </div>
        <div className="ml-auto flex items-center gap-2">
          {runs.some(r => r.status === "waiting_approval" && state.runMap[r.id] === state.activeId) &&
            <Link to="/persetujuan" className="rounded-xl bg-signal/30 px-3 py-1.5 text-xs font-bold text-[#22312a] transition hover:bg-signal/50">Ada draft PO</Link>}
          <Badge tone={modeTone}>{modeLabel}</Badge>
        </div>
      </div>
      {mode === null && <p role="alert" className="border-b border-signal/40 bg-signal/20 px-4 py-2 text-sm">Agen belum dikonfigurasi. Isi <code>LLM_API_KEY</code> dan <code>LLM_MODEL</code> di backend.</p>}

      <div className="flex-1 space-y-5 overflow-y-auto bg-[#f8faf5] px-4 py-5 sm:px-7 dark:bg-[#141d1a]">
        {!activeRuns.length && !busy ? <div className="mx-auto flex h-full max-w-2xl flex-col items-center justify-center text-center">
          <span className="grid size-16 place-items-center rounded-2xl bg-teal/12 text-teal"><Sparkle className="size-8" /></span>
          <h2 className="mt-5 text-xl font-extrabold">Halo, {user?.name.split(" ")[0] ?? "Owner"} 👋</h2>
          <p className="mt-2 text-sm leading-relaxed text-ink/60">Saya bisa membantu mengecek stok, menganalisis penjualan, menghitung barang yang berisiko habis, dan menyiapkan draft pengadaan. Semua draft tetap menunggu persetujuan Owner.</p>
          <div className="mt-6 grid w-full gap-2 sm:grid-cols-2">
            {SUGGESTIONS.map(item => <button type="button" key={item} disabled={!mode} onClick={() => void send(item)}
              className="rounded-xl border border-line bg-surface px-3.5 py-3 text-left text-xs font-semibold transition hover:border-teal hover:text-teal disabled:opacity-40">
              {item}
            </button>)}
          </div>
        </div> : <>
          {activeRuns.map(run => <article key={run.id} id={`chat-${run.id}`} className={`space-y-3 scroll-mt-4 rounded-xl transition ${selected === run.id ? "bg-teal/5 p-2 -mx-2" : ""}`}>
            <div className="flex justify-end">
              <div className="max-w-[85%] rounded-2xl rounded-br-sm bg-teal px-4 py-2.5 text-sm font-medium leading-relaxed text-white shadow-sm">{run.instruction}</div>
            </div>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-teal/12 text-teal"><Sparkle className="size-4" /></span>
              <div className="min-w-0 max-w-[90%] flex-1">
                <div className={`rounded-2xl rounded-bl-sm border px-4 py-3 text-sm leading-relaxed shadow-sm ${run.status === "failed" ? "border-alert/40 bg-alert/10" : "border-line/70 bg-surface dark:bg-white/5"}`}>
                  <AnswerText text={run.answer || "Belum ada jawaban."} />
                  {(run.plan.length > 0 || run.steps.length > 0) && <details className="mt-3 border-t border-line/70 pt-2 text-xs">
                    <summary className="cursor-pointer font-semibold text-ink/60 hover:text-teal">Lihat aktivitas ({run.steps.length} langkah)</summary>
                    {run.plan.length > 0 && <ol className="mt-2 list-decimal space-y-0.5 pl-5 text-ink/70">{run.plan.map((step, i) => <li key={i}>{step}</li>)}</ol>}
                    {run.steps.length > 0 && <ul className="mt-2 space-y-1.5 pl-1">
                      {run.steps.map((step, i) => <li key={i} className="flex items-start gap-2">
                        <span className={`mt-0.5 inline-block size-1.5 shrink-0 rounded-full ${step.ok ? "bg-teal" : "bg-alert"}`} />
                        <span><b>{TOOL_LABEL[step.tool] ?? step.tool}</b>{step.ok ? "" : " (gagal)"} — <span className="text-ink/60">{step.summary}</span></span>
                      </li>)}
                    </ul>}
                  </details>}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    {quickLinks(run).map(link => <Link key={link.to + link.label} to={link.to}
                      className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${link.label.includes("draft") ? "bg-teal text-white hover:opacity-90" : "border border-line bg-surface-soft text-ink/75 hover:border-teal hover:text-teal dark:bg-white/5"}`}>
                      {link.label}
                    </Link>)}
                  </div>
                </div>
                <div className="mt-1.5 flex items-center gap-2 pl-1 text-[11px] text-ink/50">
                  <span>{stamp(run.created_at)}</span>
                  <Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>
                </div>
              </div>
            </div>
          </article>)}
          {busy && <article className="space-y-3">
            <div className="flex justify-end"><div className="max-w-[85%] rounded-2xl rounded-br-sm bg-teal px-4 py-2.5 text-sm font-medium text-white">{pending}</div></div>
            <div className="flex items-start gap-2.5">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg bg-teal/12 text-teal"><Sparkle className="size-4" /></span>
              <div className="rounded-2xl rounded-bl-sm border border-line/70 bg-surface px-4 py-3 text-sm text-ink/60 dark:bg-white/5">
                <span className="inline-flex items-center gap-1.5"><span className="size-1.5 animate-bounce rounded-full bg-teal" /><span className="size-1.5 animate-bounce rounded-full bg-teal [animation-delay:.15s]" /><span className="size-1.5 animate-bounce rounded-full bg-teal [animation-delay:.3s]" /> Sedang membaca data toko…</span>
              </div>
            </div>
          </article>}
          {error && <p role="alert" className="rounded-xl bg-alert/10 px-4 py-2.5 text-xs font-semibold text-alert">{error}</p>}
          <div ref={bottomRef} />
        </>}
      </div>

      <form onSubmit={submit} className="border-t border-line/60 bg-[#f6f8f3] px-3 pb-4 pt-3 sm:px-6 dark:border-line dark:bg-[#1b2925]">
        <div className="mx-auto flex w-full max-w-3xl flex-col items-center gap-2.5">
          <div className="flex w-full max-w-2xl flex-wrap items-center justify-center gap-1.5">
            {COMPOSER_CHIPS.map(chip => <button type="button" key={chip.label} disabled={busy || !mode} onClick={() => void send(chip.prompt)}
              className="rounded-full border border-[#d4dbd4] bg-[#f2f4ef] px-3.5 py-1.5 text-xs font-medium text-ink/70 transition-colors duration-200 active:opacity-70 disabled:opacity-40 dark:border-line dark:bg-white/5">
              {chip.label}
            </button>)}
          </div>
          <div className="flex w-full max-w-2xl items-end gap-2 rounded-[28px] border border-[#d4dbd4] bg-[#f2f4ef] px-3 py-2 dark:border-line dark:bg-[#24332d]">
            <span className="grid size-8 shrink-0 place-items-center self-center rounded-full text-[#2a654d] dark:text-teal"><Sparkle className="size-[18px]" /></span>
            <textarea ref={inputRef} rows={1} maxLength={1000} value={text} onChange={e => setText(e.target.value)} onKeyDown={onKeyDown}
              aria-label="Instruksi untuk Asisten AI"
              placeholder="Tanya stok, minta rekomendasi, atau ketik instruksi…"
              className="max-h-32 min-h-[1.75rem] flex-1 resize-none overflow-y-auto bg-transparent py-1 text-sm leading-6 outline-none focus-visible:outline-none transition-[height] duration-200 ease-out placeholder:text-ink/45" />
            <button type="submit" disabled={busy || !mode || text.trim().length < 3} aria-label="Kirim instruksi"
              className="grid size-8 shrink-0 place-items-center self-center rounded-full bg-[#2a654d] text-white transition-colors duration-300 ease-out hover:bg-[#245543] active:scale-95 disabled:bg-[#c8d3cc] disabled:text-[#f2f4ef] dark:bg-teal dark:text-[#14201b]">
              {busy ? <ButtonSpinner /> : <SendIcon />}
            </button>
          </div>
          <p className="text-center text-[11px] text-ink/50">Enter untuk kirim · Shift+Enter untuk baris baru · Draft menunggu persetujuan Owner</p>
        </div>
      </form>
    </div>
  </div>;
}
