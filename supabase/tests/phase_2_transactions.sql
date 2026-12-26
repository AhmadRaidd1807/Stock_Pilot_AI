-- Local Supabase only. The caller runs this in psql with ON_ERROR_STOP=1.
-- All fixtures roll back even if psql disconnects after an assertion failure.
begin;
do $$
declare
 staff uuid := gen_random_uuid();
 product uuid := gen_random_uuid();
 batch uuid := gen_random_uuid();
 sale uuid := gen_random_uuid();
begin
 insert into auth.users(id,email,raw_user_meta_data)
 values(staff,staff::text||'@example.invalid','{"full_name":"Local QA"}'::jsonb);
 perform set_config('request.jwt.claim.sub',staff::text,true);
 insert into public.products(id,sku,name) values(product,product::text,'Local batch test');
 insert into public.product_batches(id,product_id,batch_code,expiry_date) values(batch,product,'QA',current_date+30);

 perform public.inventory_transaction(gen_random_uuid(),'in',product,20,batch);
 perform public.inventory_transaction(gen_random_uuid(),'out',product,3,batch);
 if (select stock from public.products where id=product) is distinct from 17 then
   raise exception 'Incorrect movement balance'; end if;

 perform public.inventory_transaction(sale,'sale',product,5,batch,null,12.50,current_date);
 perform public.inventory_transaction(sale,'sale',product,5,batch,null,12.50,current_date);
 begin
   perform public.inventory_transaction(gen_random_uuid(),'out',product,13,batch);
   raise exception 'Oversell accepted';
 exception when check_violation then null; end;
 begin
   perform public.inventory_transaction(gen_random_uuid(),'adjustment',product,1,batch,'opname');
   raise exception 'Staff adjustment accepted';
 exception when insufficient_privilege then null; end;

 if (select stock from public.products where id=product) is distinct from 12
 or (select qty from public.product_batches where id=batch) is distinct from 12
 or (select count(*) from public.stock_movements where product_id=product) <> 3
 or (select count(*) from public.sales where product_id=product) <> 1
 or (select count(*) from public.audit_logs where action='SALE_RECORDED' and entity=sale::text and actor_id=staff) <> 1
 then raise exception 'Stock, sales, batch or audit inconsistent'; end if;
end $$;
rollback;
