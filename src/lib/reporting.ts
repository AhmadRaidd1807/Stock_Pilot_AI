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

const REPORT_LABELS: Record<string, string> = {
  nama: "Nama", sku: "SKU", kategori: "Kategori", satuan: "Satuan", stok: "Stok",
  minimum: "Stok Minimum", status: "Status", tanggal: "Tanggal", produk: "Produk",
  qty: "Jumlah", harga: "Harga Jual", total: "Total Penjualan", kontak: "Kontak",
  lead_time_konfigurasi_hari: "Lead Time Konfigurasi (hari)", moq: "MOQ",
  rata_rata_penerimaan_pertama_hari: "Rata-rata Penerimaan Pertama (hari)",
  median_penerimaan_pertama_hari: "Median Penerimaan Pertama (hari)",
  sampel_penerimaan_pertama: "Sampel Penerimaan Pertama",
  rata_rata_penerimaan_lengkap_hari: "Rata-rata Penerimaan Lengkap (hari)",
  median_penerimaan_lengkap_hari: "Median Penerimaan Lengkap (hari)",
  sampel_penerimaan_lengkap: "Sampel Penerimaan Lengkap",
  po_diterima_sebagian: "PO Diterima Sebagian", waktu_penerimaan_tidak_valid: "Waktu Penerimaan Tidak Valid",
  draft: "Dalam Draft", disetujui_belum_dipesan: "Disetujui, Belum Dipesan",
  sisa_dipesan: "Sisa Pesanan", diterima: "Sudah Diterima", kedaluwarsa: "Kedaluwarsa",
  dalam_7_hari: "Dalam 7 Hari", hari_8_14: "8–14 Hari", hari_15_30: "15–30 Hari",
  nilai_terancam_estimasi: "Estimasi Nilai Berisiko", risiko_prediktif: "Risiko Prediktif",
  skor: "Skor", cakupan: "Cakupan Data", periode_hari: "Periode (hari)",
  perkiraan_harian: "Perkiraan per Hari", perkiraan_total: "Perkiraan Total", alasan: "Catatan",
  rekomendasi: "Rekomendasi", harga_beli: "Harga Beli", nilai: "Nilai Persediaan",
  jenis: "Jenis Transaksi", unit_price: "Harga per Unit",
};

export function reportFieldLabel(key: string): string {
  return REPORT_LABELS[key] ?? key.replace(/_/g, " ").replace(/\b\p{L}/gu, letter => letter.toLocaleUpperCase("id-ID"));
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
  style.textContent=`
    :root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#fff;color:#17231e;font:10pt/1.45 Arial,Helvetica,sans-serif}
    .sheet{padding:2mm 1mm}.topline{display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #28654f;padding:0 0 10px;margin-bottom:16px}
    .brand{font-size:14pt;font-weight:800;letter-spacing:-.4px;color:#28654f}.tag{font-size:8pt;color:#596a62;text-transform:uppercase;letter-spacing:1.2px}
    h1{font-size:20pt;line-height:1.15;margin:0 0 5px;color:#17231e}.meta{font-size:8.5pt;color:#526158;margin:0 0 5px}.summary{display:flex;gap:8px;margin:13px 0 16px}
    .pill{border:1px solid #d5e1da;background:#f3f7f4;border-radius:6px;padding:6px 9px;font-size:8pt;color:#30473c}
    table{border-collapse:separate;border-spacing:0;width:100%;table-layout:auto;font-size:8.2pt}
    thead{display:table-header-group}th{background:#28654f;color:#fff;text-align:left;font-weight:700;padding:8px 7px;border-right:1px solid #4b806c;vertical-align:bottom}
    th:first-child{border-top-left-radius:5px}th:last-child{border-top-right-radius:5px;border-right:0}
    td{padding:6px 7px;border-bottom:1px solid #dce6df;vertical-align:top;overflow-wrap:anywhere}
    tbody tr:nth-child(even) td{background:#f4f8f5}tr{break-inside:avoid;page-break-inside:avoid}
    .footer{margin-top:12px;padding-top:7px;border-top:1px solid #dce6df;color:#64736b;font-size:7.5pt}
    @page{size:A4 landscape;margin:13mm}
    @media screen{body{background:#eef2ef}.sheet{max-width:1200px;margin:24px auto;padding:28px;background:#fff;box-shadow:0 6px 25px #13271b18}}
  `;
  doc.head.append(style);
  const sheet=doc.createElement("main"); sheet.className="sheet";
  const topline=doc.createElement("div"); topline.className="topline";
  const brand=doc.createElement("div"); brand.className="brand"; brand.textContent="StockPilot";
  const tag=doc.createElement("div"); tag.className="tag"; tag.textContent="Laporan Operasional";
  topline.append(brand,tag);
  const heading=doc.createElement("h1"); heading.textContent=title;
  const description=doc.createElement("p"); description.className="meta"; description.textContent=context;
  const summary=doc.createElement("div"); summary.className="summary";
  for(const value of [`${rows.length.toLocaleString("id-ID")} baris data`,`Dibuat ${new Intl.DateTimeFormat("id-ID",{timeZone:"Asia/Jakarta",dateStyle:"long",timeStyle:"short"}).format(new Date())}`]) {
    const pill=doc.createElement("span"); pill.className="pill"; pill.textContent=value; summary.append(pill);
  }
  sheet.append(topline,heading,description,summary);
  const table=doc.createElement("table");
  const head=table.createTHead().insertRow();
  const fields=Object.keys(rows[0] ?? {});
  for (const key of fields) {
    const cell=doc.createElement("th"); cell.scope="col"; cell.textContent=reportFieldLabel(key); head.append(cell);
  }
  const body=table.createTBody();
  for (const row of rows) {
    const tr=body.insertRow();
    for (const key of fields) tr.insertCell().textContent=format(key,row[key]);
  }
  const footer=doc.createElement("p"); footer.className="footer"; footer.textContent="StockPilot · Dokumen laporan dibuat dari filter yang sedang dipilih.";
  sheet.append(table,footer); doc.body.replaceChildren(sheet);
  popup.focus();
  popup.print();
  return true;
}
