// Satu-satunya pintu data. Tahap 2–4: ganti isi fungsi ini dengan Supabase / FastAPI.
import { activities, audit, movement, pos, products } from "./mock";
import { statusOf } from "./format";
import { Activity, AgentReply, AuditEntry, Movement, PO, Product } from "./types";
const wait = <T,>(v: T) => new Promise<T>((r) => setTimeout(() => r(v), 150));
let poStore: PO[] = [...pos];
export const getProducts = (): Promise<Product[]> => wait(products);
export const getMovement = (): Promise<Movement[]> => wait(movement);
export const getActivities = (): Promise<Activity[]> => wait(activities);
export const getAudit = (): Promise<AuditEntry[]> => wait(audit);
export const getPOs = (): Promise<PO[]> => wait([...poStore]);
export const decidePO = (id: string, status: "approved" | "rejected"): Promise<PO[]> => {
  poStore = poStore.map((p) => (p.id === id ? { ...p, status } : p));
  return wait([...poStore]);
};
export function askAgent(q: string): Promise<AgentReply> {
  const low = products.filter((p) => statusOf(p) !== "aman");
  if (/supplier|bandingkan/i.test(q))
    return wait({ plan: ["Ambil supplier untuk barang yang ditanyakan", "Bandingkan harga, lead time, dan MOQ", "Susun kelebihan dan kekurangan"],
      tools: ["get_suppliers(product)", "compare_suppliers()"], answer: "Perbandingan supplier belum aktif di versi demo. Modul Supplier masuk tahap berikutnya." });
  if (/draft|pengadaan|po/i.test(q))
    return wait({ plan: ["Periksa stok di bawah minimum", "Hitung kebutuhan dan kuantitas", "Susun draft PO untuk persetujuan Owner"],
      tools: ["get_low_stock()", "calc_reorder_point()", "create_po_draft()"],
      answer: `Ada ${low.length} barang yang perlu dipesan. Draft PO akan menunggu persetujuan Owner di halaman Persetujuan PO.` });
  return wait({ plan: ["Baca data stok terbaru", "Pilih barang di bawah stok minimum"], tools: ["get_inventory()", "get_low_stock()"],
    answer: low.length ? `Perlu diperhatikan: ${low.slice(0, 5).map((p) => `${p.name} (${p.stock}/${p.minStock})`).join(", ")}.` : "Semua stok masih aman." });
}
