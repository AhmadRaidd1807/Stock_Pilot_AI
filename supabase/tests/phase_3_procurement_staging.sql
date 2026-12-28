-- STAGING ONLY. Run the ENTIRE file as one SQL Editor request, never selection-by-selection.
-- All writes and the short-lived test trigger/function are in one transaction and rolled back.
-- Stop if this is not an isolated staging project with migrations 001-009 and no concurrent users.
-- SQL Editor permissions and Auth schema layout differ between hosted projects. Errors are BLOCKED,
-- not a PASS; do not change role privileges or disable RLS to force success.
begin;
set local plpgsql.check_asserts=on;
create function public.phase3_staging_fail_receipt_test() returns trigger language plpgsql as $$
begin
 if new.note='inject_failure' then raise check_violation; end if;
 return new;
end $$;
create trigger phase3_staging_test_rollback before insert on public.po_receipts for each row execute function public.phase3_staging_fail_receipt_test();

do $$
declare
 owner_id uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); staff_id uuid:=gen_random_uuid();
 supplier uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); batch uuid:=gen_random_uuid();
 po uuid; line_id uuid; req uuid:=gen_random_uuid(); items jsonb; run uuid; other uuid; ai_code text;
begin
 insert into auth.users(id,email,raw_user_meta_data)
 select id,id::text||'@example.invalid','{}'::jsonb from unnest(array[owner_id,admin_id,staff_id]) id;
 update public.profiles set role='owner' where id=owner_id;
 update public.profiles set role='admin' where id=admin_id;
 insert into public.suppliers(id,name) values(supplier,'Local test');
 insert into public.products(id,sku,name,supplier_id,buy_price) values(product,product::text,'Local product',supplier,1.50);
 insert into public.product_batches(id,product_id,batch_code,expiry_date) values(batch,product,'TEST',current_date+90);
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',admin_id::text,'role','authenticated')::text,true);
 execute 'set local role authenticated';
 if current_user <> 'authenticated' or auth.uid() is distinct from admin_id then raise exception 'Role/JWT simulation failed'; end if;
 items:=jsonb_build_array(jsonb_build_object('product_id',product,'qty',5,'unit_cost','1.23'));
 po:=public.save_manual_po(null,null,supplier,'Uji','',items);
 perform public.save_manual_po(po,0,supplier,'Edit detail','Catatan',items);
 select id into strict line_id from public.purchase_order_items where po_id=po;

 begin
   perform public.save_manual_po(po,0,supplier,'Versi lawas','',items);
   assert false,'Stale edit accepted';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.save_manual_po(po,1,supplier,'Invalid','',jsonb_set(items,'{0,product_id}',to_jsonb(gen_random_uuid())));
   assert false,'Invalid product accepted';
 exception when check_violation then null; end;
 assert exists(select from public.purchase_order_items where id=line_id),'Failed edit removed original item';
 begin
   perform public.save_manual_po(null,null,gen_random_uuid(),'Bad supplier','',items);
   assert false,'Unknown supplier accepted';
 exception when check_violation then null; end;
 begin
   update public.purchase_orders set status='approved' where id=po;
   assert false,'Direct writes allowed';
 exception when insufficient_privilege then null; end;
 begin
   perform public.decide_po_reviewed(po,true,'',6.15,1);
   assert false,'Admin approved';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',staff_id::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',staff_id::text,'role','authenticated')::text,true);
 if auth.uid() is distinct from staff_id then raise exception 'Staff JWT simulation failed'; end if;
 begin
   perform public.save_manual_po(null,null,supplier,'Staf','',items);
   assert false,'Staff created draft';
 exception when insufficient_privilege then null; end;
 begin
   perform public.decide_po_reviewed(po,false,'Tolak',6.15,1);
   assert false,'Staff rejected order';
 exception when insufficient_privilege then null; end;
 begin
   perform public.receive_po_item(po,line_id,req,1,batch,'');
   assert false,'Staff received goods';
 exception when insufficient_privilege then null; end;

 perform set_config('request.jwt.claim.sub',owner_id::text,true);
 perform set_config('request.jwt.claims',json_build_object('sub',owner_id::text,'role','authenticated')::text,true);
 if auth.uid() is distinct from owner_id then raise exception 'Owner JWT simulation failed'; end if;
 begin
   perform public.decide_po(po,true,'',6.15);
   assert false,'Legacy RPC accepted';
 exception when insufficient_privilege then null; end;
 begin
   perform public.decide_po_reviewed(po,true,'',6.15,null);
   assert false,'Missing revision accepted';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.decide_po_reviewed(po,false,'Tunda',6.15,0);
   assert false,'Stale rejection accepted';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.decide_po_reviewed(po,true,'',6.15,0);
   assert false,'Stale approval accepted';
 exception when sqlstate 'PT409' then null; end;
 perform public.inventory_transaction(gen_random_uuid(),'in',product,1,batch);
 assert public.decide_po_reviewed(po,true,'',6.15,1)='needs_review','Snapshot drift ignored';
 perform public.refresh_po(po);
 assert public.decide_po_reviewed(po,true,'',99,2)='needs_review','Changed total ignored';
 assert public.decide_po_reviewed(po,true,'',6.15,2)='approved','Negotiated price not preserved';
 assert (select stock from public.products where id=product)=1,'Approval changed stock';
 begin
   perform public.decide_po_reviewed(po,true,'',6.15,2);
   assert false,'Duplicate approval';
 exception when raise_exception then null; end;
 assert (select awaiting_order from public.po_outstanding where id=line_id)=5;
 assert (select remaining from public.po_outstanding where id=line_id)=0;
 perform public.mark_po_ordered(po);
 assert (select remaining from public.po_outstanding where id=line_id)=5;
 perform public.receive_po_item(po,line_id,req,2,batch,'Pertama');
 perform public.receive_po_item(po,line_id,req,2,batch,'Pertama');
 assert (select fulfillment from public.purchase_orders where id=po)='partially_received';
 assert (select remaining from public.po_outstanding where id=line_id)=3;
 begin
   perform public.receive_po_item(po,line_id,req,1,batch,'Pertama');
   assert false,'Duplicate key changed payload';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.receive_po_item(po,line_id,gen_random_uuid(),4,batch,'');
   assert false,'Over-receiving accepted';
 exception when sqlstate 'PT409' then null; end;
 begin
   perform public.receive_po_item(po,line_id,gen_random_uuid(),1,null,'');
   assert false,'Missing batch accepted';
 exception when check_violation then null; end;
 begin
   perform public.receive_po_item(po,line_id,gen_random_uuid(),1,batch,'inject_failure');
   assert false,'Expected injected failure';
 exception when check_violation then null; end;
 assert (select stock from public.products where id=product)=3,'Rollback failed';
 assert (select qty from public.product_batches where id=batch)=3,'Batch rollback failed';
 perform public.receive_po_item(po,line_id,gen_random_uuid(),3,batch,'Selesai');
 assert (select fulfillment from public.purchase_orders where id=po)='received';
 assert not exists(select from public.po_outstanding where id=line_id);
 assert (select count(*) from public.po_receipts where item_id=line_id)=2;
 assert (select stock from public.products where id=product)=6;
 assert (select qty from public.product_batches where id=batch)=6;
 assert (select count(*) from public.audit_logs where action='PO_RECEIVED' and entity=(select o.code from public.purchase_orders o where o.id=po))=2;
 insert into public.agent_runs(instruction,mode) values('Local test','simulasi') returning id into run;
 ai_code:=public.create_po_draft(run,supplier,'AI',items);
 select o.id into strict other from public.purchase_orders o where o.code=ai_code and created_by_ai;
 assert public.decide_po_reviewed(other,false,'Tunda',7.50,0)='rejected';
end $$;
rollback;
-- Reached only if every assertion and the explicit rollback completed.
select 'PASS: assertions completed and transaction rolled back' as result,
       not exists (select 1 from pg_trigger where tgname='phase3_staging_test_rollback'
                   and tgrelid='public.po_receipts'::regclass and not tgisinternal) as trigger_removed,
       to_regprocedure('public.phase3_staging_fail_receipt_test()') is null as function_removed;
