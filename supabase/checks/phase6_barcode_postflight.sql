-- Catalog checks do not establish concurrent uniqueness across identifier namespaces.
select to_regclass('public.product_retail_barcodes') as relation;
select c.relrowsecurity,pg_catalog.pg_get_userbyid(c.relowner) as owner from pg_catalog.pg_class c where c.oid=to_regclass('public.product_retail_barcodes');
select policyname,roles,cmd,qual,with_check from pg_catalog.pg_policies where schemaname='public' and tablename='product_retail_barcodes';
select grantee,privilege_type,column_name from information_schema.column_privileges where table_schema='public' and table_name='product_retail_barcodes';
select indexdef from pg_catalog.pg_indexes where schemaname='public' and tablename='product_retail_barcodes';
