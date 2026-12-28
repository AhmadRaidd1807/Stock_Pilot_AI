-- 012 financial privilege lockdown: REVIEW AND TEST IN DISPOSABLE POSTGRES FIRST.
-- Requires compatible 010/011, backend and reviewed RLS/function definitions.
-- Atomic: any unexpected inherited privilege or missing dependency rolls everything back.
BEGIN;
SET LOCAL search_path = '';

DO $preconditions$
DECLARE r record; actual text[]; v_oid oid; f record;
BEGIN
  -- Fail closed on schema drift: unknown new columns need an explicit classification.
  FOR r IN SELECT * FROM (VALUES
    ('products',ARRAY['id','sku','name','category','unit','supplier_id','buy_price','min_stock','stock','qr_code','created_at']),
    ('sales',ARRAY['id','product_id','qty','sold_on','created_by','created_at','batch_id','unit_price']),
    ('inventory_products',ARRAY['id','sku','name','category','unit','supplier_id','buy_price','min_stock','stock','qr_code','created_at','stock_status'])
  ) AS t(relname,expected) LOOP
    v_oid:=pg_catalog.to_regclass('public.'||r.relname);
    IF v_oid IS NULL THEN RAISE EXCEPTION 'Required relation missing: %',r.relname; END IF;
    SELECT array_agg(a.attname::text ORDER BY a.attname::text) INTO actual
      FROM pg_catalog.pg_attribute a WHERE a.attrelid=v_oid AND a.attnum>0 AND NOT a.attisdropped;
    IF actual IS DISTINCT FROM ARRAY(SELECT unnest(r.expected) ORDER BY 1) THEN
      RAISE EXCEPTION 'Unexpected column set on %: %',r.relname,actual;
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c
      WHERE c.oid='public.inventory_products'::regclass AND c.relkind='v'
        AND c.reloptions @> ARRAY['security_invoker=true']) THEN
    RAISE EXCEPTION 'inventory_products must remain a security-invoker view';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid IN
      ('public.products'::regclass,'public.sales'::regclass,'public.profiles'::regclass,
       'public.purchase_orders'::regclass,'public.purchase_order_items'::regclass,
       'public.po_receipts'::regclass,'public.agent_runs'::regclass)
      AND NOT c.relrowsecurity) THEN RAISE EXCEPTION 'Required RLS is not enabled'; END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname IN ('authenticated','anon')
             AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'Client role may bypass RLS';
  END IF;
  IF pg_catalog.to_regprocedure('public.auth_role()') IS NULL OR
     pg_catalog.to_regprocedure('public.is_manager()') IS NULL THEN
    RAISE EXCEPTION 'Role helpers missing';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid IN
      (pg_catalog.to_regprocedure('public.auth_role()'),pg_catalog.to_regprocedure('public.is_manager()'))
      AND (NOT p.prosecdef OR pg_catalog.pg_get_userbyid(p.proowner)<>'postgres')) THEN
    RAISE EXCEPTION 'Role helper ownership/security requires review';
  END IF;
  IF pg_catalog.to_regprocedure('public.record_staff_creation(uuid,uuid)') IS NULL OR
     pg_catalog.has_function_privilege('authenticated','public.record_staff_creation(uuid,uuid)','EXECUTE') OR
     pg_catalog.has_function_privilege('anon','public.record_staff_creation(uuid,uuid)','EXECUTE') THEN
    RAISE EXCEPTION 'Staff audit helper missing or executable by a client role';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid=pg_catalog.to_regclass('public.po_outstanding')
                 AND c.relkind='v' AND c.reloptions @> ARRAY['security_invoker=true']) OR
     NOT pg_catalog.has_table_privilege('authenticated','public.po_outstanding','SELECT') THEN
    RAISE EXCEPTION 'Outstanding PO view unavailable or not security-invoker';
  END IF;
  IF NOT pg_catalog.has_table_privilege('authenticated','public.purchase_orders','SELECT') OR
     NOT pg_catalog.has_table_privilege('authenticated','public.purchase_order_items','SELECT') OR
     NOT pg_catalog.has_table_privilege('authenticated','public.po_receipts','SELECT') OR
     NOT pg_catalog.has_column_privilege('authenticated','public.profiles','id','SELECT') OR
     NOT pg_catalog.has_column_privilege('authenticated','public.profiles','full_name','SELECT') THEN
    RAISE EXCEPTION 'Invoker procurement underlying SELECT privileges require review';
  END IF;
  FOR f IN SELECT * FROM (VALUES ('public.po_lines(public.purchase_orders)'),
                                  ('public.po_history(public.purchase_orders)')) x(signature) LOOP
    v_oid:=pg_catalog.to_regprocedure(f.signature);
    IF v_oid IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=v_oid
       AND NOT p.prosecdef AND p.proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'PO computed field missing or not security-invoker: %',f.signature;
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated',v_oid,'EXECUTE') OR
       pg_catalog.has_function_privilege('anon',v_oid,'EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected computed-field EXECUTE: %',f.signature;
    END IF;
  END LOOP;
  -- Known definer functions must remain owned by the trusted database owner,
  -- configured with empty search_path and expose only intended EXECUTE rights.
  FOR f IN SELECT * FROM (VALUES
    ('public.manager_product_financials(uuid,uuid,text,text,integer,integer,uuid[])'),
    ('public.manager_sales_financials(uuid,uuid,date,date,integer,integer,uuid[])'),
    ('public.inventory_summary(integer,integer)'),
    ('public.inventory_transaction(uuid,text,uuid,integer,uuid,text,numeric,date)'),
    ('public.create_po_draft(uuid,uuid,text,jsonb)'),
    ('public.save_manual_po(uuid,integer,uuid,text,text,jsonb)'),
    ('public.refresh_po(uuid)'),('public.mark_po_ordered(uuid)'),
    ('public.receive_po_item(uuid,uuid,uuid,integer,uuid,text)'),
    ('public.decide_po_reviewed(uuid,boolean,text,numeric,integer)')
  ) x(signature) LOOP
    v_oid:=pg_catalog.to_regprocedure(f.signature);
    IF v_oid IS NULL THEN RAISE EXCEPTION 'Required function missing: %',f.signature; END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
      WHERE p.oid=v_oid AND p.prosecdef AND pg_catalog.pg_get_userbyid(p.proowner)='postgres'
        AND p.proconfig @> ARRAY['search_path=""']) THEN
      RAISE EXCEPTION 'Unexpected owner/security/search_path: %',f.signature;
    END IF;
    IF NOT pg_catalog.has_column_privilege((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_oid),
          'public.products','buy_price','SELECT') OR
       NOT pg_catalog.has_column_privilege((SELECT proowner FROM pg_catalog.pg_proc WHERE oid=v_oid),
          'public.sales','unit_price','SELECT') THEN
      RAISE EXCEPTION 'Function owner lacks required financial read privileges: %',f.signature;
    END IF;
    IF NOT pg_catalog.has_function_privilege('authenticated',v_oid,'EXECUTE') OR
       pg_catalog.has_function_privilege('anon',v_oid,'EXECUTE') OR EXISTS (
         SELECT 1 FROM pg_catalog.pg_proc p,
           LATERAL pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
         WHERE p.oid=v_oid AND a.grantee=0 AND a.privilege_type='EXECUTE') THEN
      RAISE EXCEPTION 'Unexpected effective function EXECUTE: %',f.signature;
    END IF;
  END LOOP;
  IF pg_catalog.to_regprocedure('public.decide_po(uuid,boolean,text,numeric)') IS NULL OR
     pg_catalog.has_function_privilege('authenticated','public.decide_po(uuid,boolean,text,numeric)','EXECUTE') OR
     pg_catalog.has_function_privilege('anon','public.decide_po(uuid,boolean,text,numeric)','EXECUTE') THEN
    RAISE EXCEPTION 'Legacy PO decision function missing or executable by client role';
  END IF;
  -- Existing role helpers use search_path=public; clients must not create there.
  IF pg_catalog.has_schema_privilege('authenticated','public','CREATE') OR
     pg_catalog.has_schema_privilege('anon','public','CREATE') THEN
    RAISE EXCEPTION 'Client CREATE on public schema requires review';
  END IF;
  -- Reject pre-existing privilege escalation paths on the profiles table.
  IF pg_catalog.has_any_column_privilege('authenticated','public.profiles','INSERT') OR
     pg_catalog.has_any_column_privilege('authenticated','public.profiles','UPDATE') OR
     pg_catalog.has_any_column_privilege('anon','public.profiles','INSERT') OR
     pg_catalog.has_any_column_privilege('anon','public.profiles','UPDATE') OR
     pg_catalog.has_table_privilege('authenticated','public.profiles','DELETE') OR
     pg_catalog.has_table_privilege('anon','public.profiles','DELETE') OR
     pg_catalog.has_table_privilege('authenticated','public.profiles','TRUNCATE') OR
     pg_catalog.has_table_privilege('anon','public.profiles','TRUNCATE') THEN
    RAISE EXCEPTION 'Profiles effective write privileges require review';
  END IF;
END;
$preconditions$;

-- Remove table-level and explicit financial column SELECT, including PUBLIC.
-- Inherited rights from other roles are deliberately not modified; assertions fail instead.
REVOKE SELECT ON public.products,public.sales,public.inventory_products FROM PUBLIC,anon,authenticated;
REVOKE SELECT (buy_price) ON public.products FROM PUBLIC,anon,authenticated;
REVOKE SELECT (unit_price) ON public.sales FROM PUBLIC,anon,authenticated;
REVOKE SELECT (buy_price) ON public.inventory_products FROM PUBLIC,anon,authenticated;
-- Clear explicit operational column ACLs too; table-level REVOKE does not do this.
-- Regrant only the authenticated allowlist below. Other roles are never modified.
REVOKE SELECT (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at)
  ON public.products FROM PUBLIC,anon,authenticated;
REVOKE SELECT (id,product_id,qty,sold_on,created_by,created_at,batch_id)
  ON public.sales FROM PUBLIC,anon,authenticated;
REVOKE SELECT (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status)
  ON public.inventory_products FROM PUBLIC,anon,authenticated;

GRANT SELECT (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at)
  ON public.products TO authenticated;
GRANT SELECT (id,product_id,qty,sold_on,created_by,created_at,batch_id)
  ON public.sales TO authenticated;
GRANT SELECT (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status)
  ON public.inventory_products TO authenticated;

DO $assertions$
DECLARE rel record; col text; role_name text; priv text;
BEGIN
  FOR rel IN SELECT * FROM (VALUES ('products','buy_price'),('sales','unit_price'),
     ('inventory_products','buy_price')) AS x(relation_name,financial_column) LOOP
    FOREACH role_name IN ARRAY ARRAY['authenticated','anon'] LOOP
      IF pg_catalog.has_column_privilege(role_name,'public.'||rel.relation_name,rel.financial_column,'SELECT') THEN
        RAISE EXCEPTION 'Effective financial SELECT remains: role %, %.%',role_name,rel.relation_name,rel.financial_column;
      END IF;
      IF pg_catalog.has_table_privilege(role_name,'public.'||rel.relation_name,'SELECT') THEN
        RAISE EXCEPTION 'Effective table SELECT remains: role %, %',role_name,rel.relation_name;
      END IF;
    END LOOP;
  END LOOP;
  FOR rel IN SELECT * FROM (VALUES
    ('products',ARRAY['id','sku','name','category','unit','supplier_id','min_stock','stock','qr_code','created_at']),
    ('sales',ARRAY['id','product_id','qty','sold_on','created_by','created_at','batch_id']),
    ('inventory_products',ARRAY['id','sku','name','category','unit','supplier_id','min_stock','stock','qr_code','created_at','stock_status'])
  ) x(relation_name,cols) LOOP
    FOREACH col IN ARRAY rel.cols LOOP
      IF pg_catalog.has_column_privilege('anon','public.'||rel.relation_name,col,'SELECT') THEN
        RAISE EXCEPTION 'Anonymous operational SELECT remains: %.%',rel.relation_name,col;
      END IF;
      IF NOT pg_catalog.has_column_privilege('authenticated','public.'||rel.relation_name,col,'SELECT') THEN
        RAISE EXCEPTION 'Operational SELECT missing: %.%',rel.relation_name,col;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH col IN ARRAY ARRAY['sku','name','category','unit','supplier_id','buy_price','min_stock','qr_code'] LOOP
    FOREACH priv IN ARRAY ARRAY['INSERT','UPDATE'] LOOP
      IF NOT pg_catalog.has_column_privilege('authenticated','public.products',col,priv) OR
         NOT pg_catalog.has_column_privilege('authenticated','public.inventory_products',col,priv) THEN
        RAISE EXCEPTION 'Product write permission missing: % %',priv,col;
      END IF;
    END LOOP;
  END LOOP;
  FOREACH col IN ARRAY ARRAY['id','stock','created_at'] LOOP
    FOREACH priv IN ARRAY ARRAY['INSERT','UPDATE'] LOOP
      IF pg_catalog.has_column_privilege('authenticated','public.products',col,priv) OR
         pg_catalog.has_column_privilege('anon','public.products',col,priv) THEN
        RAISE EXCEPTION 'Unexpected direct product write privilege: % %',priv,col;
      END IF;
    END LOOP;
  END LOOP;
  IF pg_catalog.has_any_column_privilege('anon','public.products','INSERT') OR
     pg_catalog.has_any_column_privilege('anon','public.products','UPDATE') OR
     pg_catalog.has_any_column_privilege('anon','public.inventory_products','INSERT') OR
     pg_catalog.has_any_column_privilege('anon','public.inventory_products','UPDATE') THEN
    RAISE EXCEPTION 'Unexpected anonymous product write privilege';
  END IF;
  IF pg_catalog.has_table_privilege('authenticated','public.products','DELETE') OR
     pg_catalog.has_table_privilege('anon','public.products','DELETE') THEN
    RAISE EXCEPTION 'Unexpected direct product DELETE privilege';
  END IF;
END;
$assertions$;

NOTIFY pgrst, 'reload schema';
COMMIT;
