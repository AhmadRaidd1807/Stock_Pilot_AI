-- READ ONLY. Review BEFORE any deployment; empty dimensions do not prove one store/channel.
BEGIN TRANSACTION READ ONLY;
SELECT c.relname,c.relkind,c.relrowsecurity,c.reloptions,pg_catalog.pg_get_userbyid(c.relowner) AS owner
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('products','sales','stock_movements','audit_logs',
 'sales_recording_coverage','sales_recording_coverage_events');
SELECT c.relname,a.attname,pg_catalog.format_type(a.atttypid,a.atttypmod) AS type
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
WHERE n.nspname='public' AND c.relname IN ('products','sales','stock_movements') ORDER BY c.relname,a.attnum;
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename IN ('sales','products','audit_logs');
SELECT t.tgrelid::regclass AS relation,t.tgname,t.tgenabled,p.oid::regprocedure AS helper,pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND t.tgrelid IN ('public.sales'::regclass,'public.stock_movements'::regclass);
SELECT p.oid::regprocedure AS signature,pg_catalog.pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig,
 pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND (p.proname IN ('inventory_transaction','sale_to_movement','apply_stock_movement','auth_role','is_manager')
 OR (p.prosecdef AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%sales%')) ORDER BY 1;
SELECT r.rolname,r.rolsuper,r.rolbypassrls FROM pg_catalog.pg_roles r WHERE r.rolname IN ('authenticated','anon','postgres');
SELECT r.name,pg_catalog.has_column_privilege(r.name,'public.products','buy_price','SELECT') AS product_cost,
 pg_catalog.has_column_privilege(r.name,'public.sales','unit_price','SELECT') AS sales_price,
 pg_catalog.has_table_privilege(r.name,'public.sales','TRUNCATE') AS sales_truncate
FROM (VALUES ('authenticated'),('anon')) r(name);
-- Record effective role memberships, identity sequence and advisory lock inventory.
SELECT pg_catalog.pg_get_userbyid(m.member) AS member,pg_catalog.pg_get_userbyid(m.roleid) AS member_of
FROM pg_catalog.pg_auth_members m WHERE m.member IN (SELECT oid FROM pg_catalog.pg_roles WHERE rolname IN ('authenticated','anon'));
SELECT p.oid::regprocedure AS signature,pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%advisory%';
-- Review product/batch row locks, foreign keys, external imports, channel workflows,
-- replication, multi-operation transactions and privileged maintenance separately.
SELECT conrelid::regclass AS relation,confrelid::regclass AS referenced,pg_catalog.pg_get_constraintdef(oid) AS definition
FROM pg_catalog.pg_constraint WHERE contype='f' AND (conrelid IN ('public.sales'::regclass,'public.stock_movements'::regclass)
 OR confrelid IN ('public.sales'::regclass,'public.products'::regclass,'public.product_batches'::regclass));
COMMIT;
