-- Read only. Cross-namespace duplicates must be resolved before activation.
select sku,count(*) from public.products group by sku having count(*)>1;
select qr_code,count(*) from public.products where qr_code is not null group by qr_code having count(*)>1;
select a.id as sku_product,b.id as qr_product from public.products a join public.products b on a.sku=b.qr_code where a.id<>b.id;
select to_regclass('public.product_retail_barcodes') as existing_table;
select c.relname,c.relrowsecurity,c.reloptions from pg_catalog.pg_class c where c.oid in ('public.products'::regclass,'public.inventory_products_operational'::regclass);
