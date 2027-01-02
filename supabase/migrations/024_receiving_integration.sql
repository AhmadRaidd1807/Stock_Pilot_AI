-- Phase9 atomic receiving wrapper; existing receive_po_item remains the stock authority.
begin;
alter table public.po_receipts add column phase9_request jsonb;
create function public.receive_po_batch(p_po uuid,p_item uuid,p_request uuid,p_qty int,p_expiry date,p_note text,p_price numeric default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.po_receipts; product uuid; batch uuid; result uuid; payload jsonb;
begin
 if auth.uid() is null or public.is_manager() is not true then raise insufficient_privilege; end if;
 if p_request is null or p_po is null or p_item is null or p_expiry is null or p_qty is null or p_qty<=0 or p_qty>100000
  or length(coalesce(p_note,''))>500 or (p_price is not null and (p_price::text in ('NaN','Infinity','-Infinity') or p_price<0 or p_price<>round(p_price,2))) then raise check_violation; end if;
 payload:=jsonb_build_object('po',p_po,'item',p_item,'qty',p_qty,'expiry',p_expiry,'note',coalesce(p_note,''),'price',p_price);
 perform pg_advisory_xact_lock(hashtextextended(p_request::text,1));
 perform 1 from public.purchase_orders where id=p_po for update;
 select * into prior from public.po_receipts where id=p_request;
 if found then
  if prior.actor_id=auth.uid() and prior.phase9_request=payload then return prior.id; end if;
  raise sqlstate 'PT409' using message='Kunci penerimaan sudah digunakan untuk data berbeda';
 end if;
 if p_expiry<(now() at time zone 'Asia/Jakarta')::date then raise check_violation; end if;
 select product_id into product from public.purchase_order_items where id=p_item and po_id=p_po;
 if product is null then raise foreign_key_violation; end if;
 insert into public.product_batches(product_id,batch_code,expiry_date) values(product,null,p_expiry) returning id into batch;
 result:=public.receive_po_item(p_po,p_item,p_request,p_qty,batch,coalesce(p_note,''));
 if p_price is not null then
  insert into public.product_prices(product_id,sell_price) values(product,p_price)
  on conflict(product_id) do update set sell_price=excluded.sell_price;
 end if;
 update public.po_receipts set phase9_request=payload where id=result;
 return result;
end $$;
create function public.phase9_price_audit() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' and new.sell_price=old.sell_price then return new; end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),'SELL_PRICE_CHANGED',new.product_id::text,'Harga jual produk diperbarui');
 return new;
end $$;
create trigger phase9_price_audit after insert or update on public.product_prices for each row execute function public.phase9_price_audit();
create function public.phase9_po_notify() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.status,new.fulfillment) is distinct from (old.status,old.fulfillment) then
  perform public.automation_notify('draft_po','info','Status purchase order diperbarui',
   'PO '||new.code||': '||new.status::text||' / '||new.fulfillment::text,array['owner','admin'],
   'phase9:po:'||new.id||':'||new.status::text||':'||new.fulfillment::text);
 end if;
 return new;
end $$;
create trigger phase9_po_notify after update on public.purchase_orders for each row execute function public.phase9_po_notify();
revoke all on function public.receive_po_batch(uuid,uuid,uuid,int,date,text,numeric),public.phase9_price_audit(),public.phase9_po_notify() from public,anon,authenticated;
grant execute on function public.receive_po_batch(uuid,uuid,uuid,int,date,text,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
