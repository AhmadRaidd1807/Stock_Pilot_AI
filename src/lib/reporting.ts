export type ReportRow = Record<string, unknown> & { id?: string };
export type ReportPage = { items: ReportRow[]; total: number; offset: number; limit: number };

export function jakartaDate(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jakarta", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function periodRange(period: string, now: Date = new Date()): {start?: string; end?: string} {
  if (period === "all") return {};
  const days = Number(period);
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new Error("Periode laporan tidak valid.");
  const end = jakartaDate(now);
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCDate(startDate.getUTCDate() - days + 1);
  return { start: startDate.toISOString().slice(0, 10), end };
}

export function customReportRange(start:string, end:string): {start:string;end:string} {
  const valid=(value:string)=>{
    if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const date=new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0,10)===value;
  };
  if(!valid(start) || !valid(end) || start>end) throw new Error("Rentang tanggal tidak valid.");
  return {start,end};
}

export function reportCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const fields = Object.keys(rows[0]);
  const encode = (value: unknown): string => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[\s\u0000-\u001f]*[=+@\-]/.test(text)) text = "'" + text;
    return `"${text.replace(/"/g, '""')}"`;
  };
  return [fields.map(encode).join(","), ...rows.map(row => fields.map(field => encode(row[field])).join(","))].join("\r\n");
}

export async function loadReportPages(
  get: (offset: number, limit: number) => Promise<ReportPage>, signal: AbortSignal, cap = 2000,
): Promise<ReportRow[]> {
  const result: ReportRow[] = []; const ids = new Set<string>(); let total: number | undefined;
  while (total === undefined || result.length < total) {
    if (signal.aborted) throw new DOMException("Dibatalkan", "AbortError");
    const page = await get(result.length, 100);
    signal.throwIfAborted();
    if (!Array.isArray(page.items) || !Number.isInteger(page.total) || page.total < 0 || page.offset !== result.length || page.limit !== 100)
      throw new Error("Respons halaman laporan tidak valid.");
    if (page.total > cap) throw new Error(`Laporan melebihi ${cap} baris. Persempit periode atau gunakan laporan lain.`);
    if (total !== undefined && page.total !== total) throw new Error("Data berubah saat laporan dibaca. Muat ulang laporan.");
    total = page.total;
    if (page.items.length !== Math.min(100, total - result.length)) throw new Error("Halaman laporan tidak lengkap. Muat ulang laporan.");
    for (const item of page.items) {
      if (!item || typeof item.id !== "string" || !item.id || ids.has(item.id)) throw new Error("Identitas laporan hilang atau duplikat. Muat ulang laporan.");
      ids.add(item.id); result.push(item);
    }
  }
  return result;
}

export function buildForecastSeries(
  history: {day:string;qty:number}[], periodEnd:string, daily:string|null, horizon:number, eligible:boolean,
): {day:string;recorded:number|null;forecast:number|null}[] {
  const rows: {day:string;recorded:number|null;forecast:number|null}[]=history.map(row=>({day:row.day,recorded:row.qty,forecast:null}));
  if(!eligible || daily===null || !daily.trim() || !Number.isInteger(horizon) || horizon<1 || horizon>90) return rows;
  const value=Number(daily); const cutoff=new Date(`${periodEnd}T00:00:00Z`);
  if(!Number.isFinite(value) || value<0 || Number.isNaN(cutoff.getTime()) || cutoff.toISOString().slice(0,10)!==periodEnd) return rows;
  for(let i=1;i<=horizon;i++) {
    const next=new Date(cutoff); next.setUTCDate(cutoff.getUTCDate()+i);
    rows.push({day:next.toISOString().slice(0,10),recorded:null,forecast:value});
  }
  return rows;
}

/** Human-readable descriptions; the API retains the original machine-readable codes. */
export function analyticsReason(code: string): string {
  const reasons: Record<string,string> = {
    coverage_unverified: "Kelengkapan riwayat penjualan belum dapat dipastikan.",
    insufficient_history: "Riwayat hari pengamatan belum cukup.",
    insufficient_sales_days: "Jumlah hari dengan penjualan tercatat belum cukup.",
    sales_before_product_creation: "Ada penjualan bertanggal sebelum produk dibuat.",
    new_product: "Produk belum memiliki riwayat pengamatan yang cukup.",
    missing_supplier: "Pemasok atau ketentuan pengadaan belum tersedia.",
    manager_context_required: "Informasi pengadaan hanya tersedia bagi manajer.",
    incoming_eta_unknown: "Tanggal kedatangan pesanan belum diketahui; periksa pesanan terlebih dahulu.",
    stock_availability_unknown: "Riwayat ketersediaan stok belum diketahui.",
    stockout_history_unknown: "Riwayat stok habis belum diketahui.",
    eligible: "Persyaratan data terpenuhi.",
  };
  return reasons[code] ?? "Data belum memenuhi persyaratan; periksa informasi produk.";
}

export type ReportResource = "products" | "sales" | "stock-movements" | "suppliers";

export function reportResources(type: string, analytics: boolean): ReportResource[] {
  if (analytics) return ["suppliers"];
  if (type === "Ringkasan penjualan" || type === "Pendapatan tercatat") return ["products", "sales", "suppliers"];
  if (type === "Pergerakan stok") return ["products", "stock-movements", "suppliers"];
  return ["products", "suppliers"];
}

export function reportPrint(
  title: string, context: string, rows: Record<string,unknown>[], format: (key:string,value:unknown)=>string,
): boolean {
  const popup=window.open("", "_blank");
  if (!popup) return false;
  popup.opener=null;
  const doc=popup.document;
  doc.title=title;
  doc.documentElement.lang="id";
  const style=doc.createElement("style");
  style.textContent="body{font:11pt system-ui,sans-serif;margin:24px}table{border-collapse:collapse;width:100%;font-size:9pt}th,td{border:1px solid #bbb;padding:5px;text-align:left;overflow-wrap:anywhere}thead{display:table-header-group}tr{break-inside:avoid}@page{size:landscape;margin:12mm}";
  doc.head.append(style);
  const heading=doc.createElement("h1"); heading.textContent=title;
  const description=doc.createElement("p"); description.textContent=context;
  doc.body.append(heading,description);
  const table=doc.createElement("table");
  const head=table.createTHead().insertRow();
  const fields=Object.keys(rows[0] ?? {});
  for (const key of fields) {
    const cell=doc.createElement("th"); cell.scope="col"; cell.textContent=key.replace(/_/g," "); head.append(cell);
  }
  const body=table.createTBody();
  for (const row of rows) {
    const tr=body.insertRow();
    for (const key of fields) tr.insertCell().textContent=format(key,row[key]);
  }
  doc.body.append(table);
  popup.focus();
  popup.print();
  return true;
}
