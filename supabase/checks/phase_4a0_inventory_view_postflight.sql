-- READ ONLY after manual 013. Requires SQL Editor role allowed to SET ROLE authenticated.
-- SQL runtime checks exercise caller permissions and RLS, but do not establish
-- individual JWT role behavior or PostgREST INSERT/PATCH compatibility.
BEGIN TRANSACTION READ ONLY;
SELECT c.oid::regclass AS relation,c.reloptions,pg_catalog.pg_get_userbyid(c.relowner) AS owner,
 pg_catalog.pg_get_viewdef(c.oid,true) AS definition
FROM pg_catalog.pg_class c WHERE c.oid=pg_catalog.to_regclass('public.inventory_products_operational');
SELECT a.attname,pg_catalog.has_column_privilege('authenticated',a.attrelid,a.attname,'SELECT') AS auth_select,
 pg_catalog.has_column_privilege('anon',a.attrelid,a.attname,'SELECT') AS anon_select
FROM pg_catalog.pg_attribute a WHERE a.attrelid=pg_catalog.to_regclass('public.inventory_products_operational')
 AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum;
SELECT r.role_name,pg_catalog.has_column_privilege(r.role_name,'public.products','buy_price','SELECT') AS product_financial,
 pg_catalog.has_column_privilege(r.role_name,'public.sales','unit_price','SELECT') AS sales_financial,
 pg_catalog.has_column_privilege(r.role_name,'public.inventory_products','buy_price','SELECT') AS legacy_view_financial
FROM (VALUES ('authenticated'),('anon')) r(role_name);
SET LOCAL ROLE authenticated;
-- No fixture or business write. Zero rows is valid execution but not role proof.
SELECT id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status
 FROM public.inventory_products_operational ORDER BY name,id LIMIT 5;
SELECT id,stock_status FROM public.inventory_products_operational WHERE stock_status='rendah' ORDER BY stock,id LIMIT 5;
SELECT id,sku,name FROM public.inventory_products_operational
 WHERE name ILIKE '%a%' OR sku ILIKE '%a%' ORDER BY sku,id LIMIT 5;
RESET ROLE;
COMMIT;
