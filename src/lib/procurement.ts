import { accountRequest } from "./accounts";

export type Supplier = { id: string; name: string };
export type Product = Supplier & { supplier_id: string; buy_price: number };
export type Batch = { id: string; batch_code: string; expiry_date: string };
type Receipt = { id: string; qty: number; created_at: string; note: string; actor_id: string; profiles: { full_name: string }; product_batches: Batch | null };
export type Item = { id: string; product_id: string; qty: number; cost_text: string; subtotal: string; received: number; remaining: number; products: { name: string; unit: string }; po_receipts: Receipt[] };
export type Order = { receiving_cancelled_at?:string|null;receiving_cancelled_reason?:string|null; id: string; code: string; supplier_id: string; suppliers: Supplier | null; status: string; fulfillment: string; notes: string | null; reason: string | null; revision: number; created_by_ai: boolean; created_at: string; ordered_at: string | null; decided_at: string | null; total: string; purchase_order_items: Item[] };

export function money(value: string) {
  const [whole, fraction] = value.split(".");
  return "Rp " + BigInt(whole || "0").toLocaleString("id-ID") + "," + (fraction || "").padEnd(2,"0");
}

export function cents(price: string) {
  if (!/^\d+(\.\d{0,2})?$/.test(price)) return 0n;
  const [whole, fraction = ""] = price.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

export function decimal(amount: bigint) {
  return (amount / 100n).toString() + "." + (amount % 100n).toString().padStart(2, "0");
}

export async function allPages<T>(path: string, signal: AbortSignal) {
  const rows: T[] = [];
  for (;;) {
    const separator = path.includes("?") ? "&" : "?";
    const page = await accountRequest<T[]>(path + separator + "limit=100&offset=" + rows.length, {signal});
    rows.push(...page);
    if (page.length < 100) return rows;
  }
}

export const input = "rounded-lg border border-line bg-surface px-3 py-2 text-sm max-w-full";
export const button = "rounded-lg border border-line px-3 py-2 text-sm font-semibold disabled:opacity-40";
export const fulfillmentLabel: Record<string,string> = {pending_order:"Belum dipesan", ordered:"Dipesan", partially_received:"Diterima sebagian", received:"Diterima penuh"};
