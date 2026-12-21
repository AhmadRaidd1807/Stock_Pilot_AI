import { Product } from "./types";
export const rupiah = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
export const daysUntil = (d: string) => Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);
export type Status = "habis" | "kritis" | "rendah" | "aman";
export const statusOf = (p: Product): Status => (p.stock === 0 ? "habis" : p.stock <= p.minStock * 0.5 ? "kritis" : p.stock <= p.minStock ? "rendah" : "aman");
export const STATUS_UI: Record<Status, { label: string; tone: "ok" | "warn" | "bad" | "mute" }> = {
  habis: { label: "Habis", tone: "bad" }, kritis: { label: "Kritis", tone: "bad" }, rendah: { label: "Rendah", tone: "warn" }, aman: { label: "Aman", tone: "ok" },
};
