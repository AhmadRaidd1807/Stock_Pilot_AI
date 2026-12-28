-- Read-only catalog audit before planning financial privilege lockdown.
-- No catalog result proves live role behavior or successful transactions.
BEGIN TRANSACTION READ ONLY;
SELECT p.oid::regprocedure AS signature,pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer,p.proconfig,p.provolatile AS volatility,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
               WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute,
       has_column_privilege(p.proowner,'public.products','buy_price','SELECT') AS owner_can_select_buy_price,
       has_column_privilege(p.proowner,'public.sales','unit_price','SELECT') AS owner_can_select_unit_price,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN
 ('manager_product_financials','manager_sales_financials','inventory_summary','inventory_transaction',
  'save_manual_po','mark_po_ordered','receive_po_item','create_po_draft','decide_po',
  'decide_po_reviewed','refresh_po','po_lines','po_history')
ORDER BY p.proname,p.oid;
SELECT c.relname,c.relkind,c.relrowsecurity,c.reloptions,
       has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_select,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN
 ('products','sales','inventory_products','purchase_orders','purchase_order_items','po_receipts','po_outstanding');
SELECT tablename,policyname,permissive,roles,cmd,qual,with_check FROM pg_policies
WHERE schemaname='public' AND tablename IN
 ('products','sales','purchase_orders','purchase_order_items','po_receipts','agent_runs')
ORDER BY tablename,policyname;
COMMIT;
