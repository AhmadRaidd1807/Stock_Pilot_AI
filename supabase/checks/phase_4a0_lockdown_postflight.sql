-- Read-only AFTER 012: financial auth/anon SELECT=false; auth operational columns=true; table SELECT=false. Role tests still mandatory.
BEGIN TRANSACTION READ ONLY;
-- Compare these results with the expected operational and financial allowlists.
SELECT c.relname,c.relkind,c.relrowsecurity,c.relforcerowsecurity,c.reloptions,
       pg_get_userbyid(c.relowner) AS owner,
       has_table_privilege('authenticated',c.oid,'SELECT') AS authenticated_table_select,
       has_table_privilege('anon',c.oid,'SELECT') AS anon_table_select,
       has_table_privilege('authenticated',c.oid,'INSERT') AS authenticated_table_insert,
       has_table_privilege('authenticated',c.oid,'UPDATE') AS authenticated_table_update
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN
 ('products','sales','inventory_products','profiles','purchase_orders','purchase_order_items','po_receipts','po_outstanding','agent_runs')
ORDER BY c.relname;
SELECT c.relname,a.attname,format_type(a.atttypid,a.atttypmod) AS type,
       has_column_privilege('authenticated',c.oid,a.attname,'SELECT') AS auth_select,
       has_column_privilege('anon',c.oid,a.attname,'SELECT') AS anon_select,
       has_column_privilege('authenticated',c.oid,a.attname,'INSERT') AS auth_insert,
       has_column_privilege('authenticated',c.oid,a.attname,'UPDATE') AS auth_update,
       has_column_privilege('anon',c.oid,a.attname,'INSERT') AS anon_insert,
       has_column_privilege('anon',c.oid,a.attname,'UPDATE') AS anon_update
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products','profiles')
ORDER BY c.relname,a.attnum;
-- Direct ACL sources, including PUBLIC (OID 0); column ACLs may be NULL.
SELECT c.relname,NULL::text AS column_name,CASE WHEN acl.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END AS grantee,
       acl.privilege_type,acl.is_grantable,pg_get_userbyid(acl.grantor) AS grantor
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
CROSS JOIN LATERAL aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) acl
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products','profiles')
UNION ALL
SELECT c.relname,a.attname::text,CASE WHEN acl.grantee=0 THEN 'PUBLIC' ELSE pg_get_userbyid(acl.grantee) END,
       acl.privilege_type,acl.is_grantable,pg_get_userbyid(acl.grantor)
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
JOIN pg_attribute a ON a.attrelid=c.oid AND a.attnum>0 AND NOT a.attisdropped
CROSS JOIN LATERAL aclexplode(a.attacl) acl
WHERE n.nspname='public' AND c.relname IN ('products','sales','inventory_products','profiles')
ORDER BY 1,2,3,4;
-- Membership chains are potential sources; inspect pg_has_role and inheritance semantics.
WITH RECURSIVE membership(client,role_oid,path) AS (
 SELECT rolname::text,oid,ARRAY[oid] FROM pg_roles WHERE rolname IN ('authenticated','anon')
 UNION ALL
 SELECT m.client,am.roleid,m.path||am.roleid FROM membership m
 JOIN pg_auth_members am ON am.member=m.role_oid WHERE NOT am.roleid=ANY(m.path)
)
SELECT client,pg_get_userbyid(role_oid) AS member_of,
       pg_has_role(client,role_oid,'USAGE') AS immediately_usable
FROM membership ORDER BY client,member_of;
SELECT tablename,policyname,permissive,roles,cmd,qual,with_check
FROM pg_policies WHERE schemaname='public' AND tablename IN
 ('products','sales','profiles','purchase_orders','purchase_order_items','po_receipts','agent_runs')
ORDER BY tablename,policyname;
-- SECURITY DEFINER functions callable by client roles must be reviewed for indirect
-- profile/role mutations, arbitrary SQL, financial leaks and trusted ownership.
SELECT p.oid::regprocedure AS signature,pg_get_userbyid(p.proowner) AS owner,p.prosecdef,p.proconfig,
       has_function_privilege('authenticated',p.oid,'EXECUTE') AS authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,
       EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
               WHERE x.grantee=0 AND x.privilege_type='EXECUTE') AS public_execute,
       pg_get_functiondef(p.oid) AS definition
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND
 (p.proname IN ('auth_role','is_manager','manager_product_financials','manager_sales_financials',
  'inventory_summary','inventory_transaction','create_po_draft','save_manual_po','refresh_po',
  'mark_po_ordered','receive_po_item','decide_po','decide_po_reviewed','po_lines','po_history')
  OR (p.prosecdef AND (has_function_privilege('authenticated',p.oid,'EXECUTE') OR has_function_privilege('anon',p.oid,'EXECUTE'))))
ORDER BY p.proname,p.oid;
SELECT c.relname,pg_get_viewdef(c.oid,true) AS definition,c.reloptions
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('inventory_products','po_outstanding');
-- Review publication membership and row filters; publication alone does not prove exposure.
SELECT p.pubname,p.puballtables,p.pubinsert,p.pubupdate,p.pubdelete,p.pubtruncate,
       pt.schemaname,pt.tablename,pt.attnames,pt.rowfilter
FROM pg_catalog.pg_publication p LEFT JOIN pg_catalog.pg_publication_tables pt ON pt.pubname=p.pubname
WHERE p.puballtables OR (pt.schemaname='public' AND pt.tablename IN
 ('products','sales','agent_runs','audit_logs','purchase_orders','purchase_order_items'))
ORDER BY p.pubname,pt.tablename;
-- Default grants affect future objects, not existing object grants.
SELECT pg_catalog.pg_get_userbyid(d.defaclrole) AS creator,n.nspname,d.defaclobjtype,d.defaclacl
FROM pg_catalog.pg_default_acl d LEFT JOIN pg_catalog.pg_namespace n ON n.oid=d.defaclnamespace
WHERE n.nspname='public' OR d.defaclnamespace=0 ORDER BY creator,n.nspname,d.defaclobjtype;
-- Computed relationship functions are reviewed alongside all client-callable definers above.
SELECT p.oid::regprocedure AS signature,pg_catalog.pg_get_userbyid(p.proowner) AS owner,
 p.prosecdef,p.proconfig,pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') AS auth_execute,
 pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') AS anon_execute,pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.prokind='f' AND p.pronargs>0 AND EXISTS
 (SELECT 1 FROM pg_catalog.pg_class c WHERE c.reltype=p.proargtypes[0] AND c.relnamespace=n.oid)
ORDER BY p.proname,p.oid;
-- Audit and agent history policies and ACLs: review payloads and nested links separately.
SELECT c.relname,c.relacl,c.relrowsecurity,pg_catalog.pg_get_userbyid(c.relowner) AS owner
FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
WHERE n.nspname='public' AND c.relname IN ('audit_logs','agent_runs');
SELECT tablename,policyname,roles,cmd,qual,with_check FROM pg_catalog.pg_policies
WHERE schemaname='public' AND tablename IN ('audit_logs','agent_runs') ORDER BY tablename,policyname;
SELECT t.tgrelid::regclass AS relation,t.tgname,p.oid::regprocedure AS trigger_function,
 pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_proc p ON p.oid=t.tgfoid
WHERE NOT t.tgisinternal AND t.tgrelid IN ('public.products'::regclass,'public.sales'::regclass,
 'public.agent_runs'::regclass,'public.audit_logs'::regclass) ORDER BY 1,2;

COMMIT;
