-- Postflight expected: inventory_summary definer=true, stable, empty search_path; authenticated EXECUTE true, anon/PUBLIC false. Role testing remains mandatory.
BEGIN TRANSACTION READ ONLY;
SELECT to_regprocedure('public.inventory_summary(integer,integer)') IS NOT NULL AS inventory_summary_exists;

-- Functions and effective EXECUTE; PUBLIC uses ACL grantee OID 0.
SELECT p.oid::regprocedure AS signature, pg_get_userbyid(p.proowner) AS owner,
       p.prosecdef AS security_definer, p.provolatile AS volatility, p.proconfig,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
               WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN
 ('inventory_summary','auth_role','is_manager','apply_stock_movement','sale_to_movement')
ORDER BY p.proname,p.oid;
-- Confirm each relation exists, RLS enabled, policy scope and definer table privileges.
SELECT x.name, c.oid::regclass AS relation, c.relrowsecurity, c.relforcerowsecurity,
       has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_table_select,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_table_select,
       CASE WHEN f.oid IS NULL OR c.oid IS NULL THEN NULL
            ELSE has_table_privilege(f.proowner,c.oid,'SELECT') END AS summary_owner_table_select
FROM (VALUES ('products'),('sales'),('stock_movements'),('product_batches')) x(name)
LEFT JOIN pg_namespace n ON n.nspname='public'
LEFT JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=x.name
LEFT JOIN pg_proc f ON f.oid=to_regprocedure('public.inventory_summary(integer,integer)');
SELECT tablename, policyname, permissive, roles, cmd, qual
FROM pg_policies WHERE schemaname='public' AND tablename IN
 ('products','sales','stock_movements','product_batches') ORDER BY tablename,policyname;
SELECT c.relname, a.attname,
       has_column_privilege('authenticated',c.oid,a.attname,'SELECT') AS authenticated_select,
       has_column_privilege('anon',c.oid,a.attname,'SELECT') AS anon_select,
       CASE WHEN f.oid IS NULL THEN NULL ELSE has_column_privilege(f.proowner,c.oid,a.attname,'SELECT') END AS summary_owner_select
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
LEFT JOIN pg_proc f ON f.oid=to_regprocedure('public.inventory_summary(integer,integer)')
WHERE n.nspname='public' AND (c.relname,a.attname) IN (('products','buy_price'),('sales','unit_price'));
SELECT c.relname AS table_name,t.tgname,t.tgenabled,p.oid::regprocedure AS trigger_function
FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_proc p ON p.oid=t.tgfoid
WHERE n.nspname='public' AND NOT t.tgisinternal AND p.proname IN ('apply_stock_movement','sale_to_movement');
COMMIT;
