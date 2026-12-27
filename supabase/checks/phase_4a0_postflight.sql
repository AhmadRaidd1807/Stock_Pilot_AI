-- Read-only baseline; manual review required; does not prove role isolation.
-- Read-only: effective database privileges; authenticated is shared by app roles.
BEGIN TRANSACTION READ ONLY;
SELECT n.nspname AS schema_name, c.relname AS relation, c.relkind,
       c.relrowsecurity AS rls_enabled, c.reloptions,
       has_table_privilege('authenticated', c.oid, 'SELECT') AS authenticated_table_select,
       has_table_privilege('anon', c.oid, 'SELECT') AS anon_table_select
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relname IN
  ('products','sales','product_batches','stock_movements','purchase_orders',
   'purchase_order_items','po_receipts','inventory_products','inventory_batches',
   'inventory_suppliers','po_outstanding');
SELECT c.relname AS relation, a.attname AS column_name,
       has_column_privilege('authenticated', c.oid, a.attname, 'SELECT') AS authenticated_column_select,
       has_column_privilege('anon', c.oid, a.attname, 'SELECT') AS anon_column_select
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
WHERE n.nspname = 'public' AND c.relname IN
 ('products','sales','inventory_products','purchase_order_items','po_outstanding')
 AND a.attname IN ('buy_price','unit_price','unit_cost','catalog_cost_snapshot','total','value');
SELECT tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies WHERE schemaname = 'public' AND tablename IN
 ('products','sales','product_batches','stock_movements','purchase_orders','purchase_order_items','po_receipts');
SELECT p.oid::regprocedure AS function, p.prosecdef AS security_definer, p.proconfig,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN
 ('inventory_summary','inventory_transaction','create_po_draft','decide_po',
  'decide_po_reviewed','save_manual_po','mark_po_ordered','receive_po_item');
COMMIT;
