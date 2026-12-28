import { FormEvent, KeyboardEvent, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Badge, ButtonSpinner, ReloadButton } from "../components/ui";
import { accountRequest } from "../lib/accounts";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
const formatMoney = new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rupiah = (value: number) => formatMoney.format(value);

interface Finding {
  product_id: string; name: string; sku: string; unit: string; stock: number; minimum: number;
  status: string; expired_units: number; near_expiry_units: number; batch_mismatch: boolean;
  recorded_units: number; observed_start: string | null; period_end: string; observed_days: number;
  coverage_verified: boolean; forecast_daily: string | null; ordered_remaining: number;
  draft_quantity: number; approved_unordered: number; supplier_id: string | null;
  supplier_name: string | null; configured_lead_days: number | null;
}
interface Candidate {
  product_id: string; name: string; supplier_id: string; quantity: number; moq: number;
  unit_cost: string; estimate: string; basis: "minimum_stock_gap" | "user_quantity" | "eligible_forecast";
}
interface ReceivedLead {
  supplier_id: string; observed_lead_time: {
    first: { count: number; average_days: string | null };
    complete: { count: number; average_days: string | null };
  };
}
interface Result {
  context: { days: number }; intent: string;
  plan: { id: number; objective: string; status: string; summary: string }[];
  findings: Finding[]; suggestions: Candidate[]; held: { product_id: string | null; reason: string }[];
  warnings: string[]; budget: string | null; estimate: string | null; preview_available: boolean;
  matched_products: number | null; inventory_valuation: string | null; suppliers: ReceivedLead[]; supplier_names: Record<string,string>;
  movements: { product_id: string; type: "in" | "out" | "adjustment"; qty: number; created_at: string }[];
  movement_total: number | null;
  procurement: { created_from:string; created_through:string; orders:number; statuses:Record<string,number>; outstanding_approved_value:string } | null;
  revenue: { total: string; recorded_transactions: number; start: string; end: string } | null;
}
interface Draft { id: string; code: string; supplier_id: string; status: string }
interface Run {
  id: string; instruction: string; mode: "llm" | "simulasi"; created_at: string;
  title?: string | null;
  answer: string | null; status: "running" | "waiting_approval" | "completed" | "failed";
  plan: string[]; steps: { tool: string; summary: string; ok: boolean }[]; result: Result | null; drafts: Draft[];
}
interface History { mode: string; draft_enabled: boolean; runs: Run[] }

const STATUS = {
  running: { label: "Berjalan", tone: "mute" },
  waiting_approval: { label: "Menunggu persetujuan", tone: "warn" },
  completed: { label: "Selesai", tone: "ok" },
  failed: { label: "Gagal", tone: "bad" },
} as const;
const BASIS = {
  minimum_stock_gap: "Selisih stok minimum dengan MOQ",
  user_quantity: "Kuantitas dari pengguna",
  eligible_forecast: "Prediksi memenuhi syarat",
};
const SUGGESTIONS = [
  { label: "Cek stok menipis", prompt: "Periksa stok rendah dan sebutkan produk yang perlu diperhatikan." },
  { label: "Ringkas penjualan", prompt: "Ringkas penjualan tercatat 30 hari terakhir." },
  { label: "Cek batch kedaluwarsa", prompt: "Periksa batch yang kedaluwarsa atau mendekati kedaluwarsa." },
  { label: "Siapkan rencana pengadaan", prompt: "Buat rencana pengadaan maksimal Rp500.000 untuk produk yang stoknya rendah." },
];
const titleOf = (text: string) => text.length > 42 ? text.slice(0, 42).trimEnd() + "…" : text;
const timestamp = (value: string) => new Date(value).toLocaleString("id-ID", {
  timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit",
});

function answerFor(run: Run) {
  const result = run.result;
  if (!result) return run.answer || "Hasil belum tersedia.";
  const parts: string[] = [];
  if (result.findings.length) {
    const attention = result.findings.filter(item => item.status !== "aman");
    parts.push(`Saya memeriksa ${result.findings.length} produk. ${attention.length} produk perlu diperhatikan.`);
    if (attention.length) {
      const examples = attention.slice(0, 5).map(item => `${item.name}: stok ${item.stock} ${item.unit}, minimum ${item.minimum}`);
      const rest = attention.length > 5 ? `, serta ${attention.length - 5} produk lainnya` : "";
      parts.push(`Prioritas stok: ${examples.join("; ")}${rest}.`);
    }
    const expiring = result.findings.filter(item => item.expired_units || item.near_expiry_units);
    if (expiring.length) {
      parts.push("Periksa batch: " + expiring.slice(0, 5).map(item => `${item.name} (kedaluwarsa ${item.expired_units}, mendekati ${item.near_expiry_units})`).join("; ") + ".");
    } else if (["inventory", "expiry", "planning"].includes(result.intent)) {
      parts.push("Tidak ada batch kedaluwarsa atau mendekati kedaluwarsa pada produk yang diperiksa.");
    }
  }
  if (result.revenue) parts.push(`Penjualan tercatat ${result.revenue.start} sampai ${result.revenue.end}: ${rupiah(Number(result.revenue.total))} dari ${result.revenue.recorded_transactions} transaksi.`);
  if (result.movement_total !== null) parts.push(`Pergerakan stok: ${result.movement_total} catatan dalam ${result.context.days} hari; ${result.movements.length} ditampilkan.`);
  if (result.procurement) parts.push(`Pengadaan: ${result.procurement.orders} PO pada periode ${result.procurement.created_from} sampai ${result.procurement.created_through}. Nilai sisa yang disetujui ${rupiah(Number(result.procurement.outstanding_approved_value))}.`);
  if (result.suggestions.length) parts.push(`Preview pengadaan memuat ${result.suggestions.length} item dengan estimasi ${rupiah(Number(result.estimate))}. Preview belum menyimpan draft.`);
  if (result.held.length) parts.push("Perlu tindak lanjut: " + result.held.slice(0, 4).map(item => item.reason).join("; ") + (result.held.length > 4 ? "; dan catatan lainnya." : "."));
  parts.push(...result.warnings.slice(0, 3));
  return parts.join("\n") || run.answer || "Saya belum mendapat data yang cukup untuk menyimpulkan hasil.";
}

export default function Assistant() {
  const { user } = useAuth();
  if (!user || (user.role !== "Owner" && user.role !== "Admin")) {
    return <p role="alert">Asisten tersedia untuk Owner dan Admin.</p>;
  }
  return <AgentWorkspace key={user.id + ":" + user.role} />;
}

function AgentWorkspace() {
  const [runs, setRuns] = useState<Run[]>([]);
  const [selected, setSelected] = useState("");
  const [draftEnabled, setDraftEnabled] = useState(false);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [followUp, setFollowUp] = useState(false);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [review, setReview] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [search, setSearch] = useState("");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [menuRun, setMenuRun] = useState("");
  const [editingRun, setEditingRun] = useState("");
  const [editTitle, setEditTitle] = useState("");
  const active = useRef<AbortController | null>(null);
  const historyVersion = useRef(0);
  const run = selected ? runs.find(item => item.id === selected) : undefined;
  const visibleRuns = runs.filter(item => (item.title || item.instruction).toLowerCase().includes(search.trim().toLowerCase()));

  useEffect(() => {
    const controller = new AbortController();
    const version = ++historyVersion.current;
    void accountRequest<History>("/agent/runs", { signal: controller.signal })
      .then(data => {
        if (controller.signal.aborted) return;
        setDraftEnabled(data.draft_enabled);
        if (version !== historyVersion.current) return;
        if (!supabase) throw new Error("Koneksi Supabase belum tersedia untuk membaca metadata percakapan.");
        return supabase.from("agent_run_metadata").select("run_id,title,archived_at")
          .then(({ data: metadata, error }) => {
            if (controller.signal.aborted) return;
            if (error) throw new Error("Metadata riwayat tidak dapat dimuat. Periksa akses tabel agent_run_metadata.");
            const byId = new Map((metadata ?? []).map(item => [item.run_id, item]));
            setRuns(data.runs.filter(item => byId.get(item.id)?.archived_at == null)
              .map(item => ({ ...item, title: byId.get(item.id)?.title ?? item.title ?? null })));
          });
      })
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, [revision]);
  useEffect(() => () => active.current?.abort(), []);

  function message(error: unknown) {
    return error instanceof Error ? error.message : "Tugas gagal dijalankan.";
  }

  function saveRun(update: Run) {
    historyVersion.current++;
    setRuns(items => [update, ...items.filter(item => item.id !== update.id)].slice(0, 30));
    setSelected(update.id);
  }

  async function perform(label: string, task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(label);
    setError("");
    try {
      await task(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) setError(message(error));
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy("");
    }
  }

  async function selectRun(id: string) {
    setSelected(id); setReview(null); setQuantities({});
    await perform("Memuat riwayat tugas", async signal => {
      const current = await accountRequest<Run>("/agent/runs/" + id, { signal });
      if (!signal.aborted) saveRun({ ...current, title: current.title ?? runs.find(item => item.id === id)?.title ?? null });
    });
  }

  async function send(instruction: string, items?: {product_id: string; quantity: number}[]) {
    const prior = run && ["completed","waiting_approval"].includes(run.status) && run.result ? run.id : undefined;
    await perform("Agen sedang menjalankan analisis", async signal => {
      const body = {
        instruction,
        ...(followUp && prior ? { follow_up_run_id: prior } : {}),
        ...(items?.length ? { items, ...(run?.result?.budget ? { budget: run.result.budget } : {}) } : {}),
      };
      const result = await accountRequest<Run>("/agent/runs", {
        method: "POST", body: JSON.stringify(body), signal,
      }, 75000);
      if (signal.aborted) return;
      saveRun(result); setText(""); setQuantities({}); setReview(null);
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (text.trim().length >= 3) void send(text.trim());
  }

  function submitOnEnter(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (text.trim().length >= 3 && !busy) void send(text.trim());
    }
  }

  function newChat() {
    if (busy) return;
    setSelected(""); setText(""); setError(""); setReview(null); setQuantities({}); setFollowUp(false);
    setSidebarOpen(false);
  }

  async function renameConversation(item: Run) {
    const title = editTitle.trim();
    if (!title || title.length > 80) return;
    await perform("Menyimpan nama percakapan", async signal => {
      if (!supabase) throw new Error("Koneksi Supabase belum tersedia.");
      const { error } = await supabase.from("agent_run_metadata").upsert({ run_id: item.id, title }, { onConflict: "run_id" });
      if (error) throw new Error(error.code === "42501" ? "Akun ini tidak memiliki izin mengubah riwayat." : "Nama riwayat gagal disimpan. Periksa akses tabel metadata.");
      if (!signal.aborted) {
        setRuns(items => items.map(row => row.id === item.id ? { ...row, title } : row));
        if (selected === item.id && run) setSelected(item.id);
        setEditingRun(""); setMenuRun("");
      }
    });
  }

  async function deleteConversation(item: Run) {
    if (!window.confirm(`Hapus riwayat “${item.title || titleOf(item.instruction)}”?`)) return;
    await perform("Menghapus riwayat percakapan", async signal => {
      if (!supabase) throw new Error("Koneksi Supabase belum tersedia.");
      const { error } = await supabase.from("agent_run_metadata").upsert({ run_id: item.id, archived_at: new Date().toISOString() }, { onConflict: "run_id" });
      if (error) throw new Error(error.code === "42501" ? "Akun ini tidak memiliki izin menghapus riwayat." : "Riwayat gagal dihapus. Periksa akses tabel metadata.");
      if (!signal.aborted) {
        setRuns(items => items.filter(row => row.id !== item.id));
        if (selected === item.id) {
          setSelected(""); setText(""); setError(""); setReview(null); setQuantities({}); setFollowUp(false);
        }
        setMenuRun(""); setEditingRun("");
      }
    });
  }

  function submitQuantities(event: FormEvent) {
    event.preventDefault();
    const items = Object.entries(quantities).filter(([, value]) => value.trim())
      .map(([product_id, value]) => ({ product_id, quantity: Number(value) }));
    if (items.length === 0 || items.length > 20 || items.some(item => !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 100000)) {
      setError("Pilih 1–20 produk dan masukkan kuantitas bulat 1–100.000.");
      return;
    }
    void send("Siapkan preview dari kuantitas yang saya pilih.", items);
  }

  async function confirmDraft(supplier: string) {
    if (!run || !draftEnabled || review !== supplier) return;
    await perform("Memvalidasi ulang dan menyimpan draft", async signal => {
      const draft = await accountRequest<Draft>("/agent/runs/" + run.id + "/draft", {
        method: "POST", body: JSON.stringify({ supplier_id: supplier, action_id: run.id, confirm: true }), signal,
      }, 35000);
      if (!signal.aborted) {
        saveRun({ ...run, status: "waiting_approval", drafts: [...run.drafts.filter(item => item.id !== draft.id), draft] });
        setReview(null);
      }
    });
  }

  const result = run?.result;
  const groups = new Map<string, Candidate[]>();
  result?.suggestions.forEach(item => groups.set(item.supplier_id, [...(groups.get(item.supplier_id) ?? []), item]));
  const names = new Map(result?.findings.map(item => [item.product_id, item.name]));
  const suppliers = new Map<string, string>(Object.entries(result?.supplier_names ?? {}));
  result?.findings.forEach(item => {
    if (item.supplier_id && item.supplier_name) suppliers.set(item.supplier_id, item.supplier_name);
  });
  const canFollow = !!run && ["completed","waiting_approval"].includes(run.status) && !!result;

  return <section className="relative -mx-4 -mt-6 flex h-[calc(100dvh-8rem)] min-h-[560px] overflow-hidden border-y border-line bg-paper/70 shadow-inner md:-mx-8 md:-mt-7">
    <aside className={`${sidebarOpen ? "absolute inset-y-0 left-0 z-20 flex shadow-2xl" : "hidden"} w-[min(19rem,88vw)] shrink-0 flex-col border-r border-line bg-surface md:relative md:inset-auto md:z-auto md:flex md:shadow-none`}>
      <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-4">
        <div><p className="text-sm font-bold">Percakapan</p><p className="text-xs text-ink/50">Riwayat tugas Asisten AI</p></div>
        <ReloadButton onClick={() => setRevision(n => n + 1)} disabled={!!busy} label="Muat ulang riwayat" />
      </div>
      <div className="space-y-3 border-b border-line p-3">
        <button type="button" disabled={!!busy} onClick={newChat} className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal px-3 py-3 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:opacity-50">
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
          Percakapan baru
        </button>
        <label className="relative block">
          <span className="sr-only">Cari percakapan</span>
          <svg viewBox="0 0 24 24" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink/45" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></svg>
          <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Cari percakapan" className="w-full rounded-xl border border-line bg-paper py-2.5 pl-9 pr-3 text-sm outline-none focus:border-teal focus:ring-2 focus:ring-teal/15" />
        </label>
      </div>
      <div className="flex-1 overflow-y-auto p-2">
        <p className="px-2 pb-2 pt-1 text-[11px] font-bold uppercase tracking-[.14em] text-ink/45">Terbaru</p>
        {!visibleRuns.length ? <p className="px-2 py-4 text-sm text-ink/50">{search ? "Percakapan tidak ditemukan." : "Percakapan Anda akan muncul di sini."}</p> : <ul className="space-y-1">{visibleRuns.map(item => <li key={item.id} className={`relative rounded-xl ${item.id === run?.id ? "bg-teal/10 ring-1 ring-teal/20" : "hover:bg-paper-soft"}`}>
          <div className="flex items-start">
            <button type="button" disabled={!!busy} onClick={() => { setSidebarOpen(false); setMenuRun(""); void selectRun(item.id); }} aria-current={item.id === run?.id ? "page" : undefined}
              className="min-w-0 flex-1 rounded-xl px-3 py-3 text-left transition">
              <span className="flex items-start gap-2"><span className={`mt-1.5 size-2 shrink-0 rounded-full ${item.status === "failed" ? "bg-alert" : item.status === "waiting_approval" ? "bg-kardus" : "bg-teal"}`} />
                <span className="min-w-0 flex-1"><span className="block line-clamp-2 text-sm font-medium">{titleOf(item.title || item.instruction)}</span><span className="mt-1 block text-xs text-ink/50">{timestamp(item.created_at)}</span></span>
              </span>
            </button>
            <button type="button" disabled={!!busy} onClick={() => { setMenuRun(id => id === item.id ? "" : item.id); setEditingRun(""); }} aria-label={`Opsi percakapan ${item.title || titleOf(item.instruction)}`} aria-expanded={menuRun === item.id}
              className="mr-1 mt-1 grid size-9 shrink-0 place-items-center rounded-lg text-ink/55 hover:bg-paper hover:text-ink disabled:opacity-50">
              <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="19" cy="12" r="1.7"/></svg>
            </button>
          </div>
          {menuRun === item.id && <div className="mx-2 mb-2 rounded-xl border border-line bg-surface p-2 shadow-lg">
            {editingRun === item.id ? <form onSubmit={event => { event.preventDefault(); void renameConversation(item); }} className="space-y-2">
              <label className="block text-xs font-semibold text-ink/65">Nama percakapan<input autoFocus maxLength={80} value={editTitle} onChange={event => setEditTitle(event.target.value)} className="mt-1 w-full rounded-lg border border-line bg-paper px-3 py-2 text-sm font-normal outline-none focus:border-teal" /></label>
              <div className="flex justify-end gap-2"><button type="button" onClick={() => setEditingRun("")} className="rounded-lg px-3 py-2 text-xs text-ink/60 hover:bg-paper">Batal</button><button type="submit" disabled={!editTitle.trim() || !!busy} className="rounded-lg bg-teal px-3 py-2 text-xs font-semibold text-white disabled:opacity-50">Simpan</button></div>
            </form> : <div className="grid gap-1">
              <button type="button" onClick={() => { setEditTitle(item.title || titleOf(item.instruction)); setEditingRun(item.id); }} className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm hover:bg-paper"><svg viewBox="0 0 24 24" className="size-4 text-teal" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m14 5 5 5M4 20l4.5-.8L19 8.7a2.1 2.1 0 0 0-3-3L5.5 16.2 4 20z"/></svg>Ganti nama</button>
              <button type="button" onClick={() => void deleteConversation(item)} className="flex items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-alert hover:bg-alert/5"><svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/></svg>Hapus riwayat</button>
            </div>}
          </div>}
        </li>)}</ul>}
      </div>
      <div className="border-t border-line px-4 py-3 text-xs leading-relaxed text-ink/55">AI membaca data operasional. Draft hanya disimpan setelah ditinjau dan dikonfirmasi.</div>
    </aside>

    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex h-[4.25rem] shrink-0 items-center justify-between gap-3 border-b border-line bg-surface/85 px-3 backdrop-blur sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <button type="button" onClick={() => setSidebarOpen(open => !open)} aria-label={sidebarOpen ? "Tutup riwayat" : "Buka riwayat"} aria-expanded={sidebarOpen} className="grid size-9 shrink-0 place-items-center rounded-lg border border-line text-ink/65 hover:bg-paper md:hidden">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><path d="M4 5h16M4 12h16M4 19h16" /></svg>
          </button>
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal/10 text-teal"><svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16v5M16.5 18.5h5" /></svg></div>
          <div className="min-w-0"><h1 className="truncate font-bold">StockPilot AI</h1><p className="truncate text-xs text-ink/55">Stok, penjualan, batch, dan pengadaan</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {run && <Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge>}
          <ReloadButton onClick={() => setRevision(n => n + 1)} disabled={!!busy} label="Muat ulang riwayat tugas" />
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-4 py-5 sm:px-6 lg:px-10">
        {!run ? <div className="mx-auto flex min-h-full max-w-3xl flex-col items-center justify-center py-8 text-center">
          <div className="mb-5 grid size-16 place-items-center rounded-[1.4rem] bg-teal text-white shadow-lg shadow-teal/20"><svg viewBox="0 0 24 24" className="size-8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16v5M16.5 18.5h5" /></svg></div>
          <p className="mb-2 text-xs font-bold uppercase tracking-[.16em] text-teal">Asisten operasional</p>
          <h2 className="text-2xl font-extrabold tracking-tight sm:text-3xl">Sebaiknya kita mulai dari mana?</h2>
          <p className="mt-3 max-w-xl text-sm leading-relaxed text-ink/60">Minta saya memeriksa kondisi toko, merangkum penjualan, mengecek batch, atau menyiapkan rencana pengadaan dari data yang tersimpan.</p>
          <div className="mt-6 grid w-full gap-3 text-left sm:grid-cols-2">{SUGGESTIONS.map((suggestion, index) => <button type="button" key={suggestion.label} disabled={!!busy} onClick={() => { setText(suggestion.prompt); setSidebarOpen(false); }}
            className="group rounded-2xl border border-line bg-surface p-4 text-sm shadow-sm transition hover:-translate-y-0.5 hover:border-teal/45 hover:shadow-md disabled:opacity-50">
            <span className="mb-3 grid size-8 place-items-center rounded-lg bg-paper text-teal">
              <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {index === 0 ? <><path d="M4 5h16v14H4zM8 9h8M8 13h5" /><path d="m16 16 2 2 4-4" /></> : index === 1 ? <><path d="M4 19V5M4 19h16" /><path d="m7 14 4-4 3 2 5-6" /></> : index === 2 ? <><path d="M4 6h16v14H4zM4 10h16M8 3v4M16 3v4" /><path d="M12 13v3M12 18h.01" /></> : <><path d="M4 5h16v14H4zM8 9h8M8 13h4" /><path d="m15 16 2 2 4-4" /></>}
              </svg>
            </span>
            <span className="block font-semibold">{suggestion.label}</span><span className="mt-1 block text-xs leading-relaxed text-ink/55">{suggestion.prompt}</span>
          </button>)}</div>
          <p className="mt-5 text-xs text-ink/50">AI membantu analisis dan preview. Penyimpanan draft tetap perlu konfirmasi.</p>
        </div> : <div className="mx-auto max-w-3xl space-y-7 py-2">
          <div className="flex justify-end"><div className="max-w-[88%] rounded-3xl rounded-br-md bg-teal px-4 py-3 text-sm leading-relaxed text-white shadow-sm sm:max-w-[78%] sm:px-5">
            <p className="whitespace-pre-wrap">{run.instruction}</p><p className="mt-2 text-right text-[10px] text-white/70">{timestamp(run.created_at)}</p>
          </div></div>
          <div className="flex items-start gap-3">
            <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-teal/10 text-teal"><svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3zM19 16v5M16.5 18.5h5" /></svg></div>
            <article className="min-w-0 flex-1 space-y-4 rounded-3xl rounded-tl-md border border-line bg-surface p-4 shadow-sm sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2"><div><p className="text-sm font-bold">StockPilot AI</p><p className="text-xs text-ink/50">{run.mode === "llm" ? "Analisis AI" : "Analisis operasional"}</p></div><Badge tone={STATUS[run.status].tone}>{STATUS[run.status].label}</Badge></div>
              <p className="whitespace-pre-wrap text-sm leading-7">{answerFor(run)}</p>
              {run.mode === "simulasi" && <p className="rounded-xl bg-paper px-3 py-2 text-xs text-ink/60">Menggunakan rencana operasional otomatis.</p>}
              {result ? <>
                {!!result.plan.length && <details className="rounded-xl border border-line px-3 py-2"><summary className="cursor-pointer text-sm font-semibold">Rencana dan hasil langkah</summary>
                  <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">{result.plan.map(step => <li key={step.id}>{step.objective} <span className={step.status === "failed" ? "text-alert" : "text-ink/60"}>{step.summary}</span></li>)}</ol></details>}
                {!!result.warnings.length && <div className="rounded-xl border border-kardus/30 bg-kardus/10 p-3 text-sm"><p className="mb-1 font-semibold">Catatan data</p>{result.warnings.map(warning => <p key={warning} className="mt-1 text-ink/70">{warning}</p>)}</div>}
                {result.inventory_valuation !== null && <p className="text-sm">Nilai stok pada {result.findings.length} produk yang diperiksa: <strong>{rupiah(Number(result.inventory_valuation))}</strong>.</p>}
                {result.revenue && <p className="text-sm">Pendapatan tercatat {result.revenue.start} s.d. {result.revenue.end}: <strong>{rupiah(Number(result.revenue.total))}</strong> dari {result.revenue.recorded_transactions} transaksi.</p>}
                {result.procurement && <div className="rounded-xl bg-paper p-3 text-sm"><p className="font-semibold">Ringkasan pengadaan</p><p className="mt-1">{result.procurement.orders} PO dibuat {result.procurement.created_from} s.d. {result.procurement.created_through}. PO diterima sebagian {result.procurement.statuses.approved_partially_received ?? 0}, lengkap {result.procurement.statuses.approved_received ?? 0}.</p><p className="mt-1">Nilai sisa pengadaan disetujui: {rupiah(Number(result.procurement.outstanding_approved_value))}.</p></div>}
                {!!result.suppliers.length && <details className="rounded-xl border border-line px-3 py-2"><summary className="cursor-pointer text-sm font-semibold">Lead time pemasok</summary><ul className="mt-2 space-y-2 text-sm">{result.suppliers.map((supplier, i) => <li key={supplier.supplier_id}>Pemasok {i + 1} ({suppliers.get(supplier.supplier_id) ?? supplier.supplier_id.slice(0, 8)}): penerimaan pertama rata-rata {supplier.observed_lead_time.first.average_days ?? "belum tersedia"} hari ({supplier.observed_lead_time.first.count} sampel). Penerimaan lengkap {supplier.observed_lead_time.complete.average_days ?? "belum tersedia"} hari ({supplier.observed_lead_time.complete.count} sampel).</li>)}</ul></details>}
                {result.movement_total !== null && <details className="rounded-xl border border-line px-3 py-2"><summary className="cursor-pointer text-sm font-semibold">{result.movements.length} dari {result.movement_total} pergerakan stok</summary><ul className="mt-2 space-y-1 pl-3 text-sm">{result.movements.map((item, index) => <li key={index}>{names.get(item.product_id) ?? "Produk"} · {({in:"Masuk",out:"Keluar",adjustment:"Penyesuaian"})[item.type]} {item.qty} · {new Date(item.created_at).toLocaleDateString("id-ID",{timeZone:"Asia/Jakarta"})}</li>)}</ul></details>}
                {!!result.findings.length && <form onSubmit={submitQuantities} className="space-y-3 rounded-2xl border border-line p-3 sm:p-4">
                  <div><h3 className="font-bold">Kondisi produk</h3><p className="text-xs text-ink/55">Ubah kuantitas jika ingin membuat preview pengadaan yang lebih sesuai.</p></div>
                  <ul className="divide-y divide-line">{result.findings.map(item => <li key={item.product_id} className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm">
                    <div className="min-w-0 flex-1"><strong>{item.name}</strong><span className="ml-2 text-xs text-ink/50">{item.sku}</span><p className="mt-1 text-ink/70">Stok {item.stock} {item.unit}, minimum {item.minimum}. Kedaluwarsa {item.expired_units}, dekat kedaluwarsa {item.near_expiry_units}.</p><p className="mt-1 text-xs text-ink/55">Penjualan tercatat {item.recorded_units} · {item.observed_start ?? "Awal pengamatan belum tersedia"} s.d. {item.period_end}. Prediksi {item.forecast_daily == null ? "belum tersedia" : item.forecast_daily + " per hari"}.</p>{item.batch_mismatch && <p className="mt-1 text-xs font-semibold text-alert">Jumlah batch perlu diperiksa.</p>}</div>
                    <label className="shrink-0 text-xs text-ink/60">Kuantitas preview<input className="mt-1 block w-28 rounded-lg border border-line bg-paper px-3 py-2 text-sm text-ink" type="number" min={1} max={100000} step={1} aria-label={"Jumlah " + item.name} value={quantities[item.product_id] ?? ""} onChange={e => setQuantities(old => ({ ...old, [item.product_id]: e.target.value }))} /></label>
                  </li>)}</ul>
                  <button disabled={!!busy || !Object.values(quantities).some(Boolean)} className="rounded-xl border border-line px-4 py-2 text-sm font-semibold text-teal transition hover:bg-teal/5 disabled:opacity-50">Buat preview pilihan</button>
                </form>}
                {!!result.held.length && <div className="rounded-xl bg-paper p-3"><h3 className="text-sm font-bold">Perlu ditinjau</h3><ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{result.held.map((item, i) => <li key={i}>{item.product_id && names.get(item.product_id) ? names.get(item.product_id) + ": " : ""}{item.reason}</li>)}</ul></div>}
                {!!groups.size && <div className="space-y-3 rounded-2xl border border-teal/25 bg-teal/5 p-4">
                  <div><h3 className="font-bold">Preview draft pengadaan</h3><p className="mt-1 text-sm">Estimasi <strong>{rupiah(Number(result.estimate))}</strong>{result.budget !== null ? " · batas " + rupiah(Number(result.budget)) : ""}</p></div>
                  {!draftEnabled && <p className="text-sm text-ink/60">Penyimpanan draft dari agen belum diaktifkan. Preview tetap bisa ditinjau.</p>}
                  {[...groups].map(([supplier, items]) => {
                    const draft = run.drafts.find(row => row.supplier_id === supplier);
                    return <section key={supplier} className="space-y-2 rounded-xl border border-line bg-surface p-3"><h4 className="text-sm font-bold">{suppliers.get(supplier) ?? "Pemasok"}</h4>
                      <ul className="divide-y divide-line text-sm">{items.map(item => <li key={item.product_id} className="flex justify-between gap-3 py-2"><span>{item.name}<span className="block text-xs text-ink/55">{item.quantity} × {rupiah(Number(item.unit_cost))} · {BASIS[item.basis]}</span></span><strong className="shrink-0">{rupiah(Number(item.estimate))}</strong></li>)}</ul>
                      {draft ? <Link className="inline-flex rounded-lg bg-teal px-3 py-2 text-sm font-semibold text-white" to="/pengadaan">{draft.code} · Lihat pengadaan</Link>
                        : draftEnabled && result.preview_available && (review === supplier
                          ? <div className="flex flex-wrap items-center gap-3"><button type="button" disabled={!!busy} onClick={() => void confirmDraft(supplier)} className="rounded-lg bg-teal px-3 py-2 text-sm font-semibold text-white disabled:opacity-50">{busy ? <ButtonSpinner /> : "Konfirmasi simpan draft"}</button><button type="button" onClick={() => setReview(null)} className="text-sm text-ink/60">Batal</button></div>
                          : <button type="button" disabled={!!busy} className="rounded-lg border border-teal px-3 py-2 text-sm font-semibold text-teal disabled:opacity-50" onClick={() => setReview(supplier)}>Tinjau penyimpanan draft</button>)}
                    </section>;
                  })}
                  <p className="text-xs leading-relaxed text-ink/55">Draft hanya akan tersimpan setelah Anda mengonfirmasi. Persetujuan final tetap dilakukan Owner pada halaman Persetujuan PO.</p>
                </div>}
              </> : <>{!!run.plan.length && <ol className="list-decimal space-y-1 pl-5 text-sm">{run.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>}{run.status === "waiting_approval" && <Link to="/pengadaan" className="font-semibold text-teal">Lihat pengadaan</Link>}</>}
              {canFollow && <label className="flex items-center gap-2 border-t border-line pt-3 text-xs text-ink/60"><input type="checkbox" checked={followUp} onChange={e => setFollowUp(e.target.checked)} /> Gunakan hasil ini sebagai konteks tugas berikutnya</label>}
            </article>
          </div>
        </div>}
      </div>

      <footer className="shrink-0 border-t border-line bg-surface/90 px-3 py-3 backdrop-blur sm:px-6 sm:py-4 lg:px-10">
        {error && <p role="alert" className="mx-auto mb-3 max-w-3xl rounded-xl border border-alert/20 bg-alert/5 px-3 py-2 text-sm text-alert">{error}</p>}
        {busy && <p role="status" className="mx-auto mb-2 max-w-3xl text-xs text-ink/55">{busy}</p>}
        <form onSubmit={submit} className="mx-auto flex max-w-3xl items-end gap-2 rounded-2xl border border-line bg-paper p-2 shadow-sm transition focus-within:border-teal/50 focus-within:ring-2 focus-within:ring-teal/10">
          <textarea id="task" rows={1} maxLength={1000} value={text} onChange={e => setText(e.target.value)} onKeyDown={submitOnEnter}
            aria-label="Pesan untuk Asisten AI" placeholder="Tanya soal stok, penjualan, batch, atau pengadaan…" className="max-h-32 min-h-11 min-w-0 flex-1 resize-y bg-transparent px-3 py-3 text-sm outline-none placeholder:text-ink/45" />
          <span className="hidden self-center px-2 text-xs text-ink/55 sm:inline">Otomatis</span>
          <button type="submit" disabled={!!busy || text.trim().length < 3} aria-label="Kirim pesan" title="Kirim pesan" className="grid size-11 shrink-0 place-items-center rounded-xl bg-teal text-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-40">
            {busy ? <ButtonSpinner /> : <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7" /></svg>}
          </button>
        </form>
        {!run && <div className="mx-auto mt-3 flex max-w-3xl flex-wrap justify-center gap-2">{SUGGESTIONS.slice(0, 3).map(suggestion => <button type="button" key={suggestion.label} disabled={!!busy} onClick={() => setText(suggestion.prompt)} className="rounded-full border border-line bg-paper px-3 py-1.5 text-xs font-medium text-ink/70 transition hover:border-teal hover:text-teal disabled:opacity-50">{suggestion.label}</button>)}</div>}
        <p className="mx-auto mt-2 max-w-3xl text-center text-[10px] text-ink/45">Enter untuk mengirim · Shift + Enter untuk baris baru · AI memakai data yang tercatat di aplikasi</p>
      </footer>
    </div>
  </section>;
}
