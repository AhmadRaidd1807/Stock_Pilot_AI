begin transaction read only;
select name, c.relrowsecurity as rls, has_table_privilege('authenticated',c.oid,'SELECT') as can_read,
 has_any_column_privilege('authenticated',c.oid,'INSERT') as can_insert,
 has_any_column_privilege('authenticated',c.oid,'UPDATE') as can_update,
 has_table_privilege('authenticated',c.oid,'DELETE') as can_delete
from (values ('purchase_orders'),('purchase_order_items'),('po_receipts')) r(name)
left join pg_class c on c.oid=to_regclass('public.'||name);
select p.oid::regprocedure, p.prosecdef,p.proconfig,
 has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
 has_function_privilege('anon',p.oid,'execute') as anonymous_execute
from pg_proc p where p.pronamespace='public'::regnamespace and p.proname in
 ('save_manual_po','mark_po_ordered','receive_po_item','create_po_draft','decide_po','decide_po_reviewed','refresh_po','po_lines','po_history');
select reloptions from pg_class where oid=to_regclass('public.po_outstanding');
select count(*) as inconsistent_receipts from public.po_receipts r
join public.purchase_order_items i on i.id=r.item_id
join public.stock_movements m on m.id=r.movement_id
where (m.type::text,m.qty,m.product_id,m.batch_id,m.created_by)
 is distinct from ('in'::text,r.qty,i.product_id,r.batch_id,r.actor_id);
select count(*) as over_received from (select i.id from public.purchase_order_items i
left join public.po_receipts r on r.item_id=i.id group by i.id,i.qty having sum(r.qty)>i.qty) v;
select count(*) as inconsistent_fulfillment from public.purchase_orders o
where (o.fulfillment='received' and exists (
 select 1 from public.purchase_order_items i where i.po_id=o.id and i.qty<>(select coalesce(sum(qty),0) from public.po_receipts where item_id=i.id)))
or (o.fulfillment='pending_order' and o.ordered_at is not null)
or (o.fulfillment<>'pending_order' and (o.status<>'approved' or o.ordered_at is null));

-- Expected: legacy=false/false; reviewed=true/false, security_definer=true,
-- empty search_path; wrapper owner must be able to call the internal helper.
select p.oid::regprocedure as signature, pg_get_userbyid(p.proowner) as function_owner,
       p.prosecdef as security_definer, p.proconfig as settings,
       has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
       has_function_privilege('anon',p.oid,'execute') as anon_execute,
       pg_get_functiondef(p.oid) as definition
from pg_proc p where p.oid in (
  to_regprocedure('public.decide_po(uuid,boolean,text,numeric)'),
  to_regprocedure('public.decide_po_reviewed(uuid,boolean,text,numeric,integer)'));
select has_function_privilege(w.proowner, l.oid, 'EXECUTE') as wrapper_owner_can_call_helper
from pg_proc w cross join pg_proc l
where w.oid=to_regprocedure('public.decide_po_reviewed(uuid,boolean,text,numeric,integer)')
  and l.oid=to_regprocedure('public.decide_po(uuid,boolean,text,numeric)');

-- SECURITY DEFINER lama dengan search_path public memerlukan schema yang tidak writable oleh klien.
select has_schema_privilege('anon','public','CREATE') as anon_can_create_in_public,
       has_schema_privilege('authenticated','public','CREATE') as authenticated_can_create_in_public;

commit;
