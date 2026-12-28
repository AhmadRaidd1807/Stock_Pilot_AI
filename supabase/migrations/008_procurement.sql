-- Review against the live catalog before applying. All changes share one transaction.
begin;

-- 001 used lpad(...,3), which truncates sequence values above 999.
alter table public.purchase_orders alter column code set default
  ('PO-' || to_char(now(),'YYYY') || '-' || to_char(nextval('public.po_seq'),'FM9999999999999999000'));

alter table public.purchase_orders
  add column notes text,
  add column revision integer not null default 0,
  add column ordered_at timestamptz,
  add column ordered_by uuid references public.profiles(id),
  add column fulfillment text not null default 'pending_order'
    check (fulfillment in ('pending_order','ordered','partially_received','received')),
  add constraint fulfillment_requires_approval check (fulfillment='pending_order' or status='approved');
alter table public.purchase_order_items add column catalog_cost_snapshot numeric(14,2);

create table public.po_receipts (
  id uuid primary key,
  item_id uuid not null references public.purchase_order_items(id),
  movement_id uuid not null unique references public.stock_movements(id),
  qty integer not null check (qty > 0),
  batch_id uuid references public.product_batches(id),
  batch_code text,
  expiry_date date,
  actor_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  note text not null check (length(note)<=500)
);
create index po_receipts_item on public.po_receipts(item_id);
alter table public.po_receipts enable row level security;
create policy receipts_read on public.po_receipts for select to authenticated using (public.is_manager());

-- All PO writes go through role-checked functions. Keep read policies in force.
revoke all on public.po_receipts, public.purchase_orders, public.purchase_order_items from public, anon, authenticated;
do $$
declare rel regclass; cols text;
begin
  foreach rel in array array['public.purchase_orders'::regclass,'public.purchase_order_items'::regclass,'public.po_receipts'::regclass] loop
    select string_agg(quote_ident(attname),',') into cols from pg_attribute
      where attrelid=rel and attnum>0 and not attisdropped;
    execute format('revoke insert (%1$s),update (%1$s),references (%1$s) on %2$s from public,anon,authenticated',cols,rel);
    if has_any_column_privilege('authenticated',rel,'INSERT') or has_any_column_privilege('authenticated',rel,'UPDATE')
       or has_table_privilege('authenticated',rel,'DELETE') then
      raise exception 'Periksa inherited grants pada %',rel;
    end if;
  end loop;
end $$;
grant select on public.po_receipts, public.purchase_orders, public.purchase_order_items to authenticated;

create view public.po_outstanding with (security_invoker=true) as
select i.id, i.product_id, case when o.status='approved' and o.fulfillment in ('ordered','partially_received')
       then i.qty - coalesce(sum(r.qty),0) else 0 end as remaining,
       case when o.status='draft' then i.qty else 0 end as proposed,
       case when o.status='approved' and o.fulfillment='pending_order' then i.qty else 0 end as awaiting_order
from public.purchase_order_items i join public.purchase_orders o on o.id=i.po_id
left join public.po_receipts r on r.item_id=i.id
where o.status in ('draft','approved') and o.fulfillment<>'received'
group by i.id, i.product_id, i.qty, o.status, o.fulfillment;
revoke all on public.po_outstanding from public, anon, authenticated;
grant select on public.po_outstanding to authenticated;

-- Computed PostgREST fields return one snapshot per order. Nested row limits must
-- never silently truncate the quantities or totals used by the approval panel.
create function public.po_lines(o public.purchase_orders) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',i.id,'product_id',i.product_id,'qty',i.qty,'unit_cost',i.unit_cost,
    'cost_text',i.unit_cost::text,'products',jsonb_build_object('name',p.name,'unit',p.unit),
    'received',coalesce((select sum(r.qty) from public.po_receipts r where r.item_id=i.id),0)
  ) order by i.id),'[]'::jsonb)
  from public.purchase_order_items i join public.products p on p.id=i.product_id where i.po_id=($1).id;
$$;
create function public.po_history(o public.purchase_orders) returns jsonb
language sql stable security invoker set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',r.id,'item_id',i.id,'qty',r.qty,'note',r.note,'created_at',r.created_at,
    'actor_id',r.actor_id,'profiles',jsonb_build_object('full_name',a.full_name),
    'product_batches',case when r.batch_id is not null then jsonb_build_object('batch_code',r.batch_code,'expiry_date',r.expiry_date) end
  ) order by r.created_at,r.id),'[]'::jsonb)
  from public.purchase_order_items i join public.po_receipts r on r.item_id=i.id
  left join public.profiles a on a.id=r.actor_id
  where i.po_id=($1).id;
$$;
revoke all on function public.po_lines(public.purchase_orders), public.po_history(public.purchase_orders) from public,anon;
grant execute on function public.po_lines(public.purchase_orders), public.po_history(public.purchase_orders) to authenticated;

create function public.save_manual_po(p_po uuid,p_revision integer,p_supplier uuid,p_reason text,p_notes text,p_items jsonb)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  target uuid; item jsonb; product public.products; cost numeric; amount integer;
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  if p_supplier is null or not exists(select 1 from public.suppliers where id=p_supplier)
     or coalesce(length(trim(p_reason)),0) not between 1 and 500 or length(p_notes)>500
     or jsonb_typeof(p_items) is distinct from 'array' then raise check_violation; end if;
  if jsonb_array_length(p_items) not between 1 and 100 or
     (select count(distinct x->>'product_id') from jsonb_array_elements(p_items) x) <> jsonb_array_length(p_items)
     then raise check_violation; end if;
  if p_po is null then
    insert into public.purchase_orders(supplier_id,reason,notes,created_by_ai)
      values(p_supplier,trim(p_reason),trim(p_notes),false) returning id into target;
  else
    update public.purchase_orders set supplier_id=p_supplier,reason=trim(p_reason),notes=trim(p_notes),
      revision=revision+1,needs_review=false,review_note=null
      where id=p_po and revision=p_revision and status='draft' and not created_by_ai returning id into target;
    if not found then raise sqlstate 'PT409' using message='Draft berubah atau sudah diputuskan'; end if;
    delete from public.purchase_order_items where po_id=target;
    insert into public.audit_logs(actor_id,actor_label,action,entity,description)
      select auth.uid(),full_name,'PO_DRAFT_EDITED',target::text,'Draft manual diperbarui' from public.profiles where id=auth.uid();
  end if;
  for item in select value from jsonb_array_elements(p_items) order by value->>'product_id' loop
    select * into product from public.products where id=(item->>'product_id')::uuid for share;
    amount := (item->>'qty')::int;
    cost := (item->>'unit_cost')::numeric;
    if product.id is null or product.supplier_id is distinct from p_supplier or amount is null or amount not between 1 and 100000
       or cost is null or cost not between 0 and 999999999999.99 or cost<>round(cost,2) then raise check_violation; end if;
    insert into public.purchase_order_items(po_id,product_id,qty,unit_cost,stock_snapshot,catalog_cost_snapshot)
      values(target,product.id,amount,cost,product.stock,product.buy_price);
  end loop;
  return target;
end $$;

create function public.mark_po_ordered(p_po uuid) returns uuid language plpgsql security definer set search_path='' as $$
declare po public.purchase_orders;
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  select * into po from public.purchase_orders where id=p_po for update;
  if not found or po.status<>'approved' then raise sqlstate 'PT409' using message='PO harus disetujui dahulu'; end if;
  if po.ordered_at is not null then return p_po; end if;
  update public.purchase_orders set ordered_at=now(),ordered_by=auth.uid(),fulfillment='ordered' where id=p_po;
  insert into public.audit_logs(actor_id,actor_label,action,entity,description)
    select auth.uid(),full_name,'PO_ORDERED',po.code,'Pesanan dikonfirmasi ke supplier' from public.profiles where id=auth.uid();
  return p_po;
end $$;

create function public.receive_po_item(p_po uuid,p_item uuid,p_request uuid,p_qty int,p_batch uuid,p_note text)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  po public.purchase_orders; line public.purchase_order_items; prior public.po_receipts;
  batch public.product_batches; movement uuid; memo text := trim(coalesce(p_note,''));
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  if p_request is null or p_qty is null or p_qty<=0 or length(memo)>500 then raise check_violation; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_request::text,1));
  select * into po from public.purchase_orders where id=p_po for update;
  select * into line from public.purchase_order_items where id=p_item and po_id=p_po;
  if line.id is null then raise foreign_key_violation; end if;
  select * into prior from public.po_receipts where id=p_request;
  if found then
    if (prior.item_id,prior.qty,prior.batch_id,prior.actor_id,prior.note)
       is not distinct from (p_item,p_qty,p_batch,auth.uid(),memo) then return prior.id; end if;
    raise sqlstate 'PT409' using message='Identitas penerimaan sudah digunakan';
  end if;
  if po.status<>'approved' or po.fulfillment not in ('ordered','partially_received') or
     p_qty > line.qty-(select coalesce(sum(qty),0) from public.po_receipts where item_id=p_item)
     then raise sqlstate 'PT409' using message='Periksa status pesanan dan sisa jumlah'; end if;
  -- Generate an independent movement ID; a supplied retry key cannot claim an existing stock entry.
  movement := public.inventory_transaction(gen_random_uuid(),'in',line.product_id,p_qty,p_batch,'Penerimaan '||po.code);
  select * into batch from public.product_batches where id=p_batch;
  insert into public.po_receipts(id,item_id,qty,batch_id,batch_code,expiry_date,actor_id,movement_id,note)
    values(p_request,p_item,p_qty,p_batch,batch.batch_code,batch.expiry_date,auth.uid(),movement,memo);
  update public.purchase_orders set fulfillment=case when exists (
    select 1 from public.purchase_order_items i where i.po_id=p_po and i.qty >
      (select coalesce(sum(r.qty),0) from public.po_receipts r where r.item_id=i.id)
  ) then 'partially_received' else 'received' end where id=p_po;
  insert into public.audit_logs(actor_id,actor_label,action,entity,description)
    select auth.uid(),full_name,'PO_RECEIVED',po.code,'Penerimaan '||p_request from public.profiles where id=auth.uid();
  return p_request;
end $$;

revoke all on function public.save_manual_po(uuid,integer,uuid,text,text,jsonb), public.mark_po_ordered(uuid),
  public.receive_po_item(uuid,uuid,uuid,integer,uuid,text) from public,anon,authenticated;
grant execute on function public.save_manual_po(uuid,integer,uuid,text,text,jsonb), public.mark_po_ordered(uuid),
  public.receive_po_item(uuid,uuid,uuid,integer,uuid,text) to authenticated;

create or replace function public.create_po_draft(p_run uuid, p_supplier uuid, p_reason text, p_items jsonb)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  po_id uuid; po_code text; item jsonb; prod public.products; amount int;
begin
  if not public.is_manager() then raise exception 'Hanya Owner atau Admin yang dapat membuat draft PO'; end if;
  if not exists (select 1 from public.agent_runs where id=p_run and user_id=auth.uid() and status='running') then
    raise insufficient_privilege;
  end if;
  perform pg_advisory_xact_lock(hashtext(p_supplier::text));
  select code into po_code from public.purchase_orders where run_id = p_run and supplier_id = p_supplier;
  if found then return po_code; end if;
  if p_supplier is null or coalesce(jsonb_array_length(p_items), 0) not between 1 and 100 then raise exception 'Draft PO tidak boleh kosong'; end if;
  insert into public.purchase_orders (supplier_id, reason, created_by_ai, run_id)
    values (p_supplier, p_reason, true, p_run) returning id, code into po_id, po_code;
  for item in select * from jsonb_array_elements(p_items) loop
    select * into prod from public.products where id = (item->>'product_id')::uuid for share;
    amount := (item->>'qty')::int;
    if prod.id is null or prod.supplier_id is distinct from p_supplier then raise exception 'Barang tidak cocok dengan supplier'; end if;
    if amount is null or amount < 1 or amount > 100000 then raise exception 'Jumlah pesanan tidak wajar'; end if;
    if exists (select 1 from public.purchase_order_items i join public.purchase_orders o on o.id = i.po_id
               where i.product_id = prod.id and (o.status = 'draft' or (o.status='approved' and o.fulfillment='pending_order'))) then
      raise exception '% sudah ada di draft atau PO yang menunggu pemesanan', prod.name;
    end if;
    insert into public.purchase_order_items (po_id, product_id, qty, unit_cost, stock_snapshot)
      values (po_id, prod.id, amount, prod.buy_price, prod.stock);
  end loop;
  return po_code;
end $$;

-- Keputusan Owner. Data divalidasi ulang sebelum disetujui.
create or replace function public.decide_po(p_po uuid, p_approve boolean, p_note text, p_expected_total numeric)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  po public.purchase_orders; problem text;
begin
  if public.auth_role() is distinct from 'owner' then raise exception 'Hanya Owner yang dapat menyetujui atau menolak PO'; end if;
  select * into po from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'PO tidak ditemukan'; end if;
  if po.status <> 'draft' then raise exception 'PO ini sudah diputuskan'; end if;
  if p_approve is null then raise check_violation; end if;
  if not p_approve then
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Alasan penolakan wajib diisi'; end if;
    update public.purchase_orders set status = 'rejected', decision_note = trim(p_note) where id = p_po;
    return 'rejected';
  end if;
  perform p.id from public.products p join public.purchase_order_items i on i.product_id=p.id
    where i.po_id=p_po order by p.id for share of p;
  if po.supplier_id is null or not exists(select 1 from public.purchase_order_items where po_id=p_po)
     or exists(select 1 from public.purchase_order_items where po_id=p_po and unit_cost<0)
     then raise exception 'Periksa supplier, item dan harga draft sebelum menyetujui'; end if;
  select string_agg(p.name || ': ' || concat_ws(', ',
           case when coalesce(i.catalog_cost_snapshot,i.unit_cost) is distinct from p.buy_price then 'harga berubah' end,
           case when p.supplier_id is distinct from po.supplier_id then 'supplier berubah' end,
           case when p.stock is distinct from i.stock_snapshot then 'stok berubah' end), '; ')
    into problem
    from public.purchase_order_items i join public.products p on p.id = i.product_id
    where i.po_id = p_po and (coalesce(i.catalog_cost_snapshot,i.unit_cost) is distinct from p.buy_price or p.supplier_id is distinct from po.supplier_id or p.stock is distinct from i.stock_snapshot);
  if problem is null and (select sum(qty * unit_cost) from public.purchase_order_items where po_id = p_po) is distinct from p_expected_total then
    problem := 'Isi draft berubah sejak Anda membukanya';
  end if;
  if problem is not null then
    update public.purchase_orders set needs_review = true, review_note = problem where id = p_po;
    return 'needs_review';
  end if;
  update public.purchase_orders set status = 'approved', decision_note = nullif(trim(coalesce(p_note, '')), ''),
    needs_review = false, review_note = null where id = p_po;
  return 'approved';
end $$;

-- Owner memperbarui draft dengan harga dan stok terbaru, lalu meninjau lagi.
create or replace function public.refresh_po(p_po uuid) returns text language plpgsql security definer set search_path = ''
as $$ begin
  if public.auth_role() is distinct from 'owner' then raise exception 'Hanya Owner yang dapat memperbarui draft'; end if;
  perform 1 from public.purchase_orders where id = p_po and status = 'draft' for update;
  if not found then raise exception 'Draft PO tidak tersedia'; end if;
  if exists (select 1 from public.purchase_order_items i join public.products p on p.id = i.product_id
             join public.purchase_orders o on o.id = i.po_id where o.id = p_po and p.supplier_id is distinct from o.supplier_id) then
    raise exception 'Supplier barang sudah berubah. Tolak draft ini lalu minta agen membuat yang baru';
  end if;
  update public.purchase_order_items i set unit_cost = case when i.catalog_cost_snapshot is null then p.buy_price else i.unit_cost end,
      catalog_cost_snapshot = case when i.catalog_cost_snapshot is not null then p.buy_price end, stock_snapshot = p.stock
    from public.products p where p.id = i.product_id and i.po_id = p_po;
  update public.purchase_orders set revision=revision+1, needs_review = false, review_note = null where id = p_po;
  return 'refreshed';
end $$;


create function public.decide_po_reviewed(p_po uuid,p_approve boolean,p_note text,p_expected_total numeric,p_revision integer)
returns text language plpgsql security definer set search_path='' as $$
begin
  if public.auth_role() is distinct from 'owner' then raise insufficient_privilege; end if;
  perform 1 from public.purchase_orders where id=p_po and revision=p_revision for update;
  if not found then raise sqlstate 'PT409' using message='Versi draft berubah. Buka kembali PO.'; end if;
  return public.decide_po(p_po,p_approve,p_note,p_expected_total);
end $$;
revoke all on function public.decide_po_reviewed(uuid,boolean,text,numeric,integer) from public,anon;
grant execute on function public.decide_po_reviewed(uuid,boolean,text,numeric,integer) to authenticated;

notify pgrst, 'reload schema';
commit;
