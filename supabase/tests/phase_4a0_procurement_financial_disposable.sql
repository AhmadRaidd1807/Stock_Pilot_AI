-- Disposable local Supabase only, after 008 and 009. Run with psql -v ON_ERROR_STOP=1.
begin;
-- DISPOSABLE DATABASE ONLY. This script revokes privileges, creates fixtures and
-- installs a temporary test trigger within a transaction; never run on shared Supabase.
-- In the same session set stockpilot.disposable_test='I_UNDERSTAND_DISPOSABLE_ONLY'.
do $$ begin
 if current_setting('stockpilot.disposable_test',true) is distinct from 'I_UNDERSTAND_DISPOSABLE_ONLY'
 then raise exception 'Disposable database opt-in required'; end if;
end $$;
revoke select on public.products,public.sales from public,anon,authenticated;
revoke select (buy_price) on public.products from public,anon,authenticated;
revoke select (unit_price) on public.sales from public,anon,authenticated;
grant select (id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at) on public.products to authenticated;
grant select (id,product_id,batch_id,qty,sold_on,created_by,created_at) on public.sales to authenticated;
do $$ begin
 if has_column_privilege('authenticated','public.products','buy_price','SELECT') or
    has_column_privilege('authenticated','public.sales','unit_price','SELECT') then
   raise exception 'Inherited privileges invalidate restricted simulation';
 end if;
end $$;

set local plpgsql.check_asserts=on;
create function pg_temp.fail_receipt_for_test() returns trigger language plpgsql as $$
begin
 if new.note='inject_failure' then raise check_violation; end if;
 return new;
end $$;
create trigger local_test_rollback before insert on public.po_receipts for each row execute function pg_temp.fail_receipt_for_test();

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
 execute 'set local role authenticated';
 items:=jsonb_build_array(jsonb_build_object('product_id',product,'qty',5,'unit_cost','1.23'));
 po:=public.save_manual_po(null,null,supplier,'Uji','',items);
 perform public.save_manual_po(po,0,supplier,'Edit detail','Catatan',items);
 select id into strict line_id from public.purchase_order_items where po_id=po;
 assert (select (public.po_lines(o)->0->>'cost_text')::numeric = 1.23 from public.purchase_orders o where o.id=po), 'Manager PO line unavailable after restricted product grants';
 begin
   perform buy_price from public.products where id=product;
   raise exception 'Direct buy_price read still allowed';
 exception when insufficient_privilege then null; end;
 begin
   perform unit_price from public.sales limit 1;
   raise exception 'Direct unit_price read still allowed';
 exception when insufficient_privilege then null; end;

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
