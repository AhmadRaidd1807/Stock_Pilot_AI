-- READ ONLY. Catalog checks are not proof of snapshot, atomicity or concurrency correctness.
BEGIN TRANSACTION READ ONLY;
SELECT c.relname,c.relrowsecurity,pg_catalog.pg_get_userbyid(c.relowner) AS owner,c.relacl
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('sales_recording_coverage','sales_recording_coverage_events');
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename IN ('sales_recording_coverage','sales_recording_coverage_events','sales');
SELECT t.tgname,t.tgenabled,p.oid::regprocedure AS helper,pg_catalog.pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig,
 pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
 pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE t.tgrelid='public.sales'::regclass AND NOT t.tgisinternal ORDER BY t.tgname;
SELECT p.oid::regprocedure AS signature,pg_catalog.pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.provolatile,p.proconfig,
 pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
 pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
 EXISTS (SELECT 1 FROM pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a WHERE a.grantee=0 AND a.privilege_type='EXECUTE') AS public_execute
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname IN ('sales_coverage_change','sales_coverage_snapshot','sales_coverage_reconciliation','sales_coverage_history');
SELECT r.name,
 pg_catalog.has_any_column_privilege(r.name,'public.sales_recording_coverage','INSERT') AS coverage_insert,
 pg_catalog.has_any_column_privilege(r.name,'public.sales_recording_coverage','UPDATE') AS coverage_update,
 pg_catalog.has_table_privilege(r.name,'public.sales_recording_coverage','DELETE') AS coverage_delete,
 pg_catalog.has_any_column_privilege(r.name,'public.sales_recording_coverage_events','SELECT') AS direct_event_select,
 pg_catalog.has_column_privilege(r.name,'public.products','buy_price','SELECT') AS direct_product_cost,
 pg_catalog.has_column_privilege(r.name,'public.sales','unit_price','SELECT') AS direct_sale_price
FROM (VALUES ('authenticated'),('anon')) r(name);
SELECT r.name,pg_catalog.has_sequence_privilege(r.name,'public.sales_recording_coverage_events_id_seq','USAGE') AS direct_sequence_usage
FROM (VALUES ('authenticated'),('anon')) r(name);
COMMIT;
