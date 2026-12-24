export type Role = "Owner" | "Admin" | "Staf";
export interface User { id: string; name: string; role: Role }
export interface Product {
  id: string; sku: string; name: string; category: string; unit: string; supplier: string;
  buyPrice: number; minStock: number; stock: number; nearestExpiry?: string;
}
export interface PO {
  id: string; supplier: string; reason: string; createdBy: string; createdAt: string;
  status: "draft" | "approved" | "rejected";
  items: { name: string; qty: number; unitCost: number }[];
}
export interface AgentReply { plan: string[]; tools: string[]; answer: string }
export interface AuditEntry { time: string; actor: string; role: "AI" | Role; action: string; entity: string; desc: string; result: "Berhasil" | "Menunggu" | "Ditolak" }
export interface Activity { who: string; text: string; time: string }
export interface Movement { hari: string; masuk: number; keluar: number }
