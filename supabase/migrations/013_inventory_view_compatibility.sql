-- Review and test on disposable PostgreSQL/PostgREST before manual deployment.
-- Keeps inventory_products unchanged; never reopens financial SELECT.
BEGIN;
SET LOCAL search_path = '';
DO $$
BEGIN
 IF pg_catalog.to_regclass('public.inventory_products_operational') IS NOT NULL THEN
  RAISE EXCEPTION 'inventory_products_operational already exists; inspect before proceeding';
 END IF;
END $$;
CREATE VIEW public.inventory_products_operational WITH (security_invoker=true) AS
 SELECT p.id,p.sku,p.name,p.category,p.unit,p.supplier_id,p.min_stock,p.stock,p.qr_code,p.created_at,
 CASE WHEN p.stock=0 THEN 'habis' WHEN p.stock<=p.min_stock THEN 'rendah' ELSE 'aman' END AS stock_status
 FROM public.products AS p;
REVOKE ALL ON public.inventory_products_operational FROM PUBLIC, anon, authenticated;
GRANT SELECT (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status)
 ON public.inventory_products_operational TO authenticated;
DO $$
DECLARE col text; role_name text; priv text; actual text[];
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid='public.inventory_products_operational'::regclass
   AND c.relkind='v' AND c.reloptions @> ARRAY['security_invoker=true']
   AND pg_catalog.pg_get_userbyid(c.relowner)='postgres') THEN
   RAISE EXCEPTION 'Unexpected operational view owner or security mode';
 END IF;
 SELECT array_agg(a.attname::text ORDER BY a.attname::text) INTO actual
 FROM pg_catalog.pg_attribute a WHERE a.attrelid='public.inventory_products_operational'::regclass
 AND a.attnum>0 AND NOT a.attisdropped;
 IF actual IS DISTINCT FROM ARRAY(SELECT unnest(ARRAY['id','sku','name','category','unit','supplier_id','min_stock','stock','qr_code','created_at','stock_status']) ORDER BY 1) THEN
  RAISE EXCEPTION 'Unexpected operational view columns: %',actual;
 END IF;
 FOREACH col IN ARRAY ARRAY['id','sku','name','category','unit','supplier_id','min_stock','stock','qr_code','created_at','stock_status'] LOOP
  IF NOT pg_catalog.has_column_privilege('authenticated','public.inventory_products_operational',col,'SELECT') OR
     pg_catalog.has_column_privilege('anon','public.inventory_products_operational',col,'SELECT') THEN
   RAISE EXCEPTION 'Unexpected operational view SELECT on %',col;
  END IF;
 END LOOP;
 FOREACH col IN ARRAY ARRAY['id','sku','name','category','unit','supplier_id','min_stock','stock','qr_code','created_at'] LOOP
  IF NOT pg_catalog.has_column_privilege('authenticated','public.products',col,'SELECT') THEN
   RAISE EXCEPTION 'Underlying operational SELECT missing on products.%',col;
  END IF;
 END LOOP;
 FOREACH role_name IN ARRAY ARRAY['anon','authenticated'] LOOP
  IF pg_catalog.has_column_privilege(role_name,'public.products','buy_price','SELECT') OR
     pg_catalog.has_column_privilege(role_name,'public.sales','unit_price','SELECT') OR
     pg_catalog.has_column_privilege(role_name,'public.inventory_products','buy_price','SELECT') OR
     pg_catalog.has_table_privilege(role_name,'public.products','SELECT') OR
     pg_catalog.has_table_privilege(role_name,'public.sales','SELECT') OR
     pg_catalog.has_table_privilege(role_name,'public.inventory_products','SELECT') THEN
   RAISE EXCEPTION 'Financial lockdown is not effective for %',role_name;
  END IF;
  FOREACH col IN ARRAY ARRAY['id','stock','created_at'] LOOP
   FOREACH priv IN ARRAY ARRAY['INSERT','UPDATE'] LOOP
    IF pg_catalog.has_column_privilege(role_name,'public.products',col,priv) THEN
     RAISE EXCEPTION 'Unexpected product % on % for %',priv,col,role_name;
    END IF;
   END LOOP;
  END LOOP;
 END LOOP;
 FOREACH col IN ARRAY ARRAY['sku','name','category','unit','supplier_id','buy_price','min_stock','qr_code'] LOOP
  FOREACH priv IN ARRAY ARRAY['INSERT','UPDATE'] LOOP
   IF NOT pg_catalog.has_column_privilege('authenticated','public.products',col,priv) OR
      pg_catalog.has_column_privilege('anon','public.products',col,priv) THEN
    RAISE EXCEPTION 'Unexpected product write permission % on %',priv,col;
   END IF;
  END LOOP;
 END LOOP;
 IF pg_catalog.has_any_column_privilege('authenticated','public.inventory_products_operational','INSERT') OR
    pg_catalog.has_any_column_privilege('authenticated','public.inventory_products_operational','UPDATE') OR
    pg_catalog.has_any_column_privilege('anon','public.inventory_products_operational','INSERT') OR
    pg_catalog.has_any_column_privilege('anon','public.inventory_products_operational','UPDATE') THEN
  RAISE EXCEPTION 'Unexpected operational view write privilege';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class WHERE oid='public.products'::regclass AND relrowsecurity) THEN
  RAISE EXCEPTION 'products RLS disabled';
 END IF;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
