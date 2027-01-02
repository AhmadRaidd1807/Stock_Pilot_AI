-- Cancel only the unreceived remainder of an ordered PO; never reverse received stock.
begin;
alter table public.purchase_orders add column receiving_cancelled_at timestamptz,
 add column receiving_cancelled_by uuid references public.profiles(id),add column receiving_cancelled_reason text;
create function public.cancel_po_receiving(p_po uuid,p_reason text) returns uuid language plpgsql security definer set search_path='' as $$
declare po public.purchase_orders;
begin
 if public.auth_role() is distinct from 'owner' then raise insufficient_privilege; end if;
 if length(btrim(coalesce(p_reason,''))) not between 1 and 500 then raise check_violation; end if;
 select * into po from public.purchase_orders where id=p_po for update;
 if not found then raise foreign_key_violation; end if;
 if po.receiving_cancelled_at is not null then return po.id; end if;
 if po.status<>'approved' or po.fulfillment not in ('ordered','partially_received') then raise sqlstate 'PT409' using message='PO tidak dapat dibatalkan penerimaannya'; end if;
 update public.purchase_orders set receiving_cancelled_at=now(),receiving_cancelled_by=auth.uid(),receiving_cancelled_reason=btrim(p_reason) where id=p_po;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),'PO_RECEIVING_CANCELLED',po.code,'Sisa penerimaan dibatalkan: '||btrim(p_reason));
 perform public.automation_notify('draft_po','warning','Penerimaan PO dibatalkan','Sisa penerimaan '||po.code||' dibatalkan oleh Owner.',array['owner','admin'],'phase9:po-cancel:'||p_po);
 return p_po;
end $$;
create function public.phase9_cancelled_receipt_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.purchase_order_items i join public.purchase_orders o on o.id=i.po_id where i.id=new.item_id and o.receiving_cancelled_at is not null) then
  raise sqlstate 'PT409' using message='Sisa penerimaan PO sudah dibatalkan';
 end if;
 return new;
end $$;
create trigger phase9_cancelled_receipt_guard before insert on public.po_receipts for each row execute function public.phase9_cancelled_receipt_guard();
create function public.phase9_cancelled_order_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if old.receiving_cancelled_at is not null and (new.receiving_cancelled_at is null or new.fulfillment is distinct from old.fulfillment) then raise sqlstate 'PT409' using message='Penerimaan PO sudah ditutup'; end if;
 if new.receiving_cancelled_at is distinct from old.receiving_cancelled_at and public.auth_role() is distinct from 'owner' then raise insufficient_privilege; end if;
 return new;
end $$;
create trigger phase9_cancelled_order_guard before update on public.purchase_orders for each row execute function public.phase9_cancelled_order_guard();
create or replace view public.po_outstanding with (security_invoker=true) as
select i.id,i.product_id,case when o.status='approved' and o.fulfillment in ('ordered','partially_received') then i.qty-coalesce(sum(r.qty),0) else 0 end as remaining,
 case when o.status='draft' then i.qty else 0 end as proposed,
 case when o.status='approved' and o.fulfillment='pending_order' then i.qty else 0 end as awaiting_order
from public.purchase_order_items i join public.purchase_orders o on o.id=i.po_id left join public.po_receipts r on r.item_id=i.id
where o.status in ('draft','approved') and o.fulfillment<>'received' and o.receiving_cancelled_at is null
group by i.id,i.product_id,i.qty,o.status,o.fulfillment;
revoke all on function public.cancel_po_receiving(uuid,text),public.phase9_cancelled_receipt_guard(),public.phase9_cancelled_order_guard() from public,anon,authenticated;
grant execute on function public.cancel_po_receiving(uuid,text) to authenticated;
notify pgrst,'reload schema';
commit;
