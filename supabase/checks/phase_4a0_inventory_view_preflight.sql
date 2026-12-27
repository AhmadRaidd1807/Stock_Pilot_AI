-- READ ONLY. Execute before 013; save ACL and dependency results privately.
BEGIN TRANSACTION READ ONLY;
SELECT c.oid::regclass AS relation,c.relkind,c.reloptions,pg_catalog.pg_get_userbyid(c.relowner) AS owner,c.relrowsecurity,c.relacl
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products','inventory_products_operational');
SELECT c.relname,a.attname,pg_catalog.has_column_privilege('authenticated',c.oid,a.attname,'SELECT') AS authenticated_select,
 pg_catalog.has_column_privilege('anon',c.oid,a.attname,'SELECT') AS anon_select,
 pg_catalog.has_column_privilege('authenticated',c.oid,a.attname,'INSERT') AS authenticated_insert,
 pg_catalog.has_column_privilege('authenticated',c.oid,a.attname,'UPDATE') AS authenticated_update
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
JOIN pg_catalog.pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products','inventory_products_operational')
ORDER BY c.relname,a.attnum;
SELECT c.oid::regclass AS dependent_view,pg_catalog.pg_get_viewdef(c.oid,true) AS definition
FROM pg_catalog.pg_depend d JOIN pg_catalog.pg_rewrite r ON d.classid='pg_rewrite'::regclass AND d.objid=r.oid
JOIN pg_catalog.pg_class c ON c.oid=r.ev_class
WHERE d.refobjid=pg_catalog.to_regclass('public.inventory_products') AND c.oid<>d.refobjid;
SELECT p.oid::regprocedure AS signature,pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND pg_catalog.pg_get_functiondef(p.oid) ILIKE '%inventory_products%';
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename='products';
COMMIT;
