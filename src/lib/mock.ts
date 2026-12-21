import { Activity, AuditEntry, Movement, PO, Product } from "./types";
const P = (id: string, sku: string, name: string, category: string, unit: string, supplier: string, buyPrice: number, minStock: number, stock: number, nearestExpiry?: string): Product =>
  ({ id, sku, name, category, unit, supplier, buyPrice, minStock, stock, nearestExpiry });
export const products: Product[] = [
  P("1", "MYK-002", "Minyak Goreng 1 Liter", "Sembako", "pouch", "CV Sumber Pangan", 16500, 20, 5, "2027-03-10"),
  P("2", "BRS-005", "Beras Premium 5 Kg", "Sembako", "sak", "PT Pangan Makmur", 68000, 15, 4),
  P("3", "GLA-002", "Gula Pasir 1 Kg", "Sembako", "pcs", "CV Sumber Pangan", 14500, 15, 9),
  P("4", "SSU-001", "Susu UHT Full Cream 1L", "Minuman", "kotak", "UD Maju Jaya", 18500, 20, 6, "2026-12-30"),
  P("5", "MIE-001", "Mi Instan Goreng", "Makanan", "bungkus", "PT Pangan Makmur", 2700, 40, 12),
  P("6", "TLR-001", "Telur Ayam Negeri 1 Kg", "Sembako", "kg", "UD Maju Jaya", 27000, 15, 3, "2026-12-26"),
  P("7", "AIR-600", "Air Mineral 600 ml", "Minuman", "botol", "PT Tirta Abadi", 3000, 48, 72),
  P("8", "BSK-010", "Biskuit Assorted", "Makanan", "kaleng", "CV Rasa Nusantara", 32000, 10, 0),
  P("9", "DTR-090", "Deterjen Bubuk 800 g", "Rumah Tangga", "pcs", "PT Bersih Lestari", 21500, 12, 28),
  P("10", "SBN-004", "Sabun Mandi Batang", "Rumah Tangga", "pcs", "PT Bersih Lestari", 3100, 20, 52),
  P("11", "TEH-003", "Teh Celup 25 Kantong", "Minuman", "kotak", "UD Maju Jaya", 7200, 12, 11),
  P("12", "ROT-007", "Roti Tawar", "Makanan", "bungkus", "CV Rasa Nusantara", 13000, 6, 8, "2026-12-24"),
];
export const pos: PO[] = [
  { id: "PO-2026-014", supplier: "CV Sumber Pangan", createdBy: "StockPilot AI (diajukan Dewi, Admin)", createdAt: "2026-12-21", status: "draft",
    reason: "Minyak goreng dan gula di bawah batas minimum. Rata-rata terjual 5 unit/hari dengan lead time 3 hari.",
    items: [{ name: "Minyak Goreng 1 Liter", qty: 48, unitCost: 16500 }, { name: "Gula Pasir 1 Kg", qty: 30, unitCost: 14500 }] },
  { id: "PO-2026-013", supplier: "UD Maju Jaya", createdBy: "StockPilot AI (diajukan Dewi, Admin)", createdAt: "2026-12-20", status: "draft",
    reason: "Telur dan susu UHT kritis; telur juga mendekati kedaluwarsa sehingga pesanan dibuat dalam jumlah kecil.",
    items: [{ name: "Telur Ayam Negeri 1 Kg", qty: 20, unitCost: 27000 }, { name: "Susu UHT Full Cream 1L", qty: 24, unitCost: 18500 }] },
  { id: "PO-2026-012", supplier: "PT Pangan Makmur", createdBy: "StockPilot AI (diajukan Dewi, Admin)", createdAt: "2026-12-19", status: "draft",
    reason: "Beras tersisa 4 sak dari minimum 15.", items: [{ name: "Beras Premium 5 Kg", qty: 20, unitCost: 68000 }] },
  { id: "PO-2026-011", supplier: "PT Tirta Abadi", createdBy: "Dewi (Admin)", createdAt: "2026-12-14", status: "approved",
    reason: "Restock rutin mingguan.", items: [{ name: "Air Mineral 600 ml", qty: 96, unitCost: 3000 }] },
];
export const movement: Movement[] = [
  { hari: "Sen", masuk: 40, keluar: 28 }, { hari: "Sel", masuk: 12, keluar: 31 }, { hari: "Rab", masuk: 55, keluar: 26 },
  { hari: "Kam", masuk: 8, keluar: 35 }, { hari: "Jum", masuk: 30, keluar: 41 }, { hari: "Sab", masuk: 22, keluar: 52 }, { hari: "Min", masuk: 15, keluar: 38 },
];
export const activities: Activity[] = [
  { who: "StockPilot AI", text: "Menyusun draft PO-2026-014 untuk CV Sumber Pangan", time: "08.02" },
  { who: "StockPilot AI", text: "Menganalisis 12 produk; 7 di bawah stok minimum", time: "08.00" },
  { who: "Siti (Staf)", text: "Mencatat stok keluar Air Mineral 600 ml, 24 botol", time: "Kemarin" },
  { who: "Revan (Owner)", text: "Menyetujui PO-2026-011", time: "14 Des" },
];
export const audit: AuditEntry[] = [
  { time: "21 Des 08.02", actor: "StockPilot AI", role: "AI", action: "CREATE_PO_DRAFT", entity: "PO-2026-014", desc: "Membuat draft PO untuk CV Sumber Pangan", result: "Menunggu" },
  { time: "21 Des 08.00", actor: "StockPilot AI", role: "AI", action: "AI_ANALYSIS", entity: "Seluruh stok", desc: "Menghitung ROP dan kebutuhan stok 7 hari", result: "Berhasil" },
  { time: "20 Des 16.40", actor: "Siti", role: "Staf", action: "STOCK_OUT", entity: "Air Mineral 600 ml", desc: "Mencatat 24 botol keluar", result: "Berhasil" },
  { time: "20 Des 10.15", actor: "Dewi", role: "Admin", action: "CREATE_PO_DRAFT", entity: "PO-2026-013", desc: "Meminta AI menyusun draft PO UD Maju Jaya", result: "Menunggu" },
  { time: "19 Des 13.20", actor: "Revan", role: "Owner", action: "REJECT_PO", entity: "PO-2026-009", desc: "Menolak PO karena harga di atas supplier lain", result: "Ditolak" },
  { time: "14 Des 14.05", actor: "Revan", role: "Owner", action: "APPROVE_PO", entity: "PO-2026-011", desc: "Menyetujui PO PT Tirta Abadi", result: "Berhasil" },
];
