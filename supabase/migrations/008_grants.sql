-- Perbaikan grants untuk project Supabase yang tidak memberi default SELECT
-- secara otomatis kepada role authenticated saat tabel dibuat.
-- Aman dijalankan ulang. RLS tetap menjadi pembatas baris utama.
BEGIN;

-- Pastikan anon tidak pernah membaca data operasional secara langsung.
REVOKE ALL ON
  public.profiles, public.suppliers, public.products, public.product_batches,
  public.stock_movements, public.sales, public.purchase_orders,
  public.purchase_order_items, public.audit_logs, public.agent_runs,
  public.schedules, public.inventory_products, public.inventory_suppliers,
  public.inventory_batches
FROM PUBLIC, anon;

GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.po_seq TO authenticated;

-- SELECT tabel penuh diperlukan oleh view security_invoker (inventory_products)
-- serta query backend dengan select=* / JOIN.
GRANT SELECT ON
  public.profiles, public.suppliers, public.products, public.product_batches,
  public.stock_movements, public.sales, public.purchase_orders,
  public.purchase_order_items, public.audit_logs, public.agent_runs,
  public.schedules
TO authenticated;

-- Penulisan master hanya pada kolom yang diizinkan; saldo diubah lewat inventory_transaction.
GRANT INSERT (sku, name, category, unit, supplier_id, buy_price, min_stock, qr_code),
      UPDATE (sku, name, category, unit, supplier_id, buy_price, min_stock, qr_code)
  ON public.products TO authenticated;
GRANT INSERT (name, contact, lead_time_days, moq),
      UPDATE (name, contact, lead_time_days, moq)
  ON public.suppliers TO authenticated;
GRANT INSERT (product_id, batch_code, expiry_date),
      UPDATE (batch_code, expiry_date)
  ON public.product_batches TO authenticated;
GRANT UPDATE (full_name, role) ON public.profiles TO authenticated;
GRANT INSERT, UPDATE ON public.purchase_orders, public.purchase_order_items, public.agent_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedules TO authenticated;

-- View inventory (security_invoker = true) memerlukan grant di view dan tabel dasar.
GRANT SELECT, INSERT, UPDATE ON
  public.inventory_products, public.inventory_suppliers, public.inventory_batches
TO authenticated;

-- Audit log hanya bisa dibaca; penulisan dilakukan oleh trigger SECURITY DEFINER.
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.audit_logs FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.stock_movements, public.sales
FROM PUBLIC, anon, authenticated;

COMMIT;
