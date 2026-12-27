-- Read-only dependency inspection; no catalog result proves role behavior.
BEGIN TRANSACTION READ ONLY;
SELECT v.relation_name, to_regclass('public.' || v.relation_name) AS relation_oid
FROM (VALUES ('products'),('sales'),('profiles'),('inventory_products')) AS v(relation_name);
SELECT table_name, column_name, data_type, is_nullable
FROM information_schema.columns WHERE table_schema='public'
AND ((table_name='products' AND column_name IN ('id','supplier_id','category','name','sku','buy_price'))
  OR (table_name='sales' AND column_name IN ('id','product_id','sold_on','unit_price'))
  OR (table_name='profiles' AND column_name IN ('id','role')))
ORDER BY table_name, ordinal_position;
SELECT p.oid::regprocedure AS signature, pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer, p.proconfig,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('auth_role','is_manager','inventory_summary','inventory_transaction','create_po_draft');
SELECT c.relname, c.relkind, c.relrowsecurity, c.reloptions,
       has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_table_select,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_table_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products');
SELECT c.relname, a.attname,
       has_column_privilege('authenticated',c.oid,a.attname,'SELECT') AS authenticated_select,
       has_column_privilege('anon',c.oid,a.attname,'SELECT') AS anon_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
WHERE n.nspname='public' AND (c.relname,a.attname) IN
  (('products','buy_price'),('sales','unit_price'),('inventory_products','buy_price'));
SELECT p.oid::regprocedure AS existing_target FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('manager_product_financials','manager_sales_financials');
COMMIT;
