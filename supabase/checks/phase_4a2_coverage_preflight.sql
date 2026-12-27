-- READ ONLY. Catalog and aggregate evidence; NOT proof of business-recording completeness.
BEGIN TRANSACTION READ ONLY;
SELECT c.relname,c.relkind,c.relrowsecurity,c.reloptions,pg_catalog.pg_get_userbyid(c.relowner) AS owner
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN
 ('sales','products','product_batches','stock_movements','audit_logs','inventory_products_operational');
SELECT c.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
WHERE n.nspname='public' AND c.relname IN ('sales','products','product_batches','stock_movements','audit_logs')
ORDER BY c.relname,a.attnum;
SELECT t.tgrelid::regclass AS relation,t.tgname,t.tgenabled,p.oid::regprocedure AS function,
 pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND t.tgrelid IN ('public.sales'::regclass,'public.stock_movements'::regclass)
ORDER BY 1,2;
SELECT p.oid::regprocedure AS function,pg_catalog.pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig,
 pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND p.proname IN
 ('inventory_transaction','sale_to_movement','apply_stock_movement','manager_product_financials','manager_sales_financials');
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename IN ('sales','products','stock_movements','product_batches','audit_logs');
-- Presence, earliest/latest and record counts never establish missing-day coverage.
SELECT min(sold_on) AS earliest_recorded_sale,max(sold_on) AS latest_recorded_sale,
 count(*) AS recorded_sales,count(DISTINCT sold_on) AS dates_with_records FROM public.sales;
COMMIT;
