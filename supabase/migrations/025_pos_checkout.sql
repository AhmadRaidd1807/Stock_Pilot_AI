-- Phase9 POS: server pricing, FEFO allocation and manual payment snapshot.
-- Reuses sale_cart -> inventory_transaction; never creates a second stock mutation path.
begin;
alter table public.products add column is_active boolean not null default true;
create sequence public.phase9_receipt_seq;
create table public.pos_receipts(
 id uuid primary key,code text not null unique,actor_id uuid not null references public.profiles(id),
 created_at timestamptz not null default now(),sold_on date not null,
 store_name text not null default 'StockPilot AI',
 payment_method text not null check(payment_method in ('cash','qris','transfer','debit','other')),
 payment_reference text not null default '',total numeric(14,2) not null check(total>=0),
 amount_received numeric(14,2) not null,change numeric(14,2) not null check(change>=0),
 items jsonb not null,request_payload jsonb not null
);
alter table public.pos_receipts enable row level security;
revoke all on public.pos_receipts from public,anon,authenticated;
grant select(id,code,actor_id,created_at,sold_on,store_name,payment_method,payment_reference,total,amount_received,change,items) on public.pos_receipts to authenticated;
create policy pos_receipts_read on public.pos_receipts for select to authenticated using(public.auth_role() is not null and (public.is_manager() or actor_id=auth.uid()));
create function public.pos_checkout(p_id uuid,p_items jsonb,p_expected numeric,p_method text,p_paid numeric,p_reference text,p_date date,p_store text)
returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.pos_receipts; payload jsonb; item record; p public.products; price numeric; total numeric:=0; paid numeric;
 batch record; remaining int; take int; lines jsonb:='[]'; snapshot jsonb:='[]'; seq bigint;
begin
 if auth.uid() is null or public.auth_role() is null then raise insufficient_privilege; end if;
 if length(btrim(coalesce(p_store,''))) not between 1 and 120 or p_id is null or p_date is null or p_method not in ('cash','qris','transfer','debit','other') or p_method is null
 or p_expected is null or p_expected::text in ('NaN','Infinity','-Infinity') or p_paid::text in ('NaN','Infinity','-Infinity') or p_expected<0 or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30
 or length(coalesce(p_reference,''))>200 then raise check_violation; end if;
 payload:=jsonb_build_object('items',p_items,'expected',p_expected,'method',p_method,'paid',p_paid,'reference',coalesce(p_reference,''));
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,1));
 select * into prior from public.pos_receipts where id=p_id;
 if found then
  if prior.actor_id=auth.uid() and prior.request_payload=payload then return prior.id; end if;
  raise sqlstate 'PT409' using message='Kunci checkout telah digunakan';
 end if;
 if p_date<>(now() at time zone 'Asia/Jakarta')::date then raise check_violation; end if;
 if exists(select 1 from jsonb_array_elements(p_items) x where jsonb_typeof(x) is distinct from 'object'
  or jsonb_typeof(x->'qty') is distinct from 'number' or (x->>'qty') !~ '^[0-9]+$'
  or not(x ?& array['product_id','qty']) or (select count(*) from jsonb_object_keys(x))<>2) then raise check_violation; end if;
 if (select count(distinct x->>'product_id') from jsonb_array_elements(p_items) x)<>jsonb_array_length(p_items) then raise check_violation; end if;
 perform 1 from public.products where id in (select (x->>'product_id')::uuid from jsonb_array_elements(p_items) x) order by id for update;
 for item in select * from jsonb_to_recordset(p_items) as x(product_id uuid,qty int) loop
  if item.qty is null or item.qty<=0 or item.qty>100000 then raise check_violation; end if;
  select * into p from public.products where id=item.product_id;
  if p.id is null or not p.is_active or p.stock<item.qty then raise sqlstate 'PT409' using message='Produk tidak aktif atau stok tidak cukup'; end if;
  select sell_price into price from public.product_prices where product_id=p.id for share;
  if price is null or price::text in ('NaN','Infinity','-Infinity') then raise sqlstate 'PT409' using message='Harga jual belum tersedia'; end if;
  total:=total+price*item.qty;
  snapshot:=snapshot||jsonb_build_array(jsonb_build_object('product_id',p.id,'name',p.name,'sku',p.sku,'qty',item.qty,'unit_price',price::text,'subtotal',(price*item.qty)::text));
  remaining:=item.qty;
  if not exists(select 1 from public.product_batches where product_id=p.id) then
   lines:=lines||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'product_id',p.id,'batch_id',null,'qty',remaining,'unit_price',price));
  else
   for batch in select id,qty from public.product_batches where product_id=p.id and qty>0 and expiry_date>=p_date order by expiry_date,id for update loop
    take:=least(remaining,batch.qty);
    lines:=lines||jsonb_build_array(jsonb_build_object('id',gen_random_uuid(),'product_id',p.id,'batch_id',batch.id,'qty',take,'unit_price',price));
    remaining:=remaining-take;exit when remaining=0;
   end loop;
   if remaining>0 then raise sqlstate 'PT409' using message='Stok batch layak jual tidak cukup'; end if;
  end if;
 end loop;
 if total<>p_expected then raise sqlstate 'PT409' using message='Harga berubah. Periksa ulang keranjang sebelum membayar'; end if;
 paid:=case when p_method='cash' then p_paid else coalesce(p_paid,total) end;
 if paid is null or paid<total or paid<>round(paid,2) then raise check_violation; end if;
 -- sale_cart historically bounds 30 allocation rows. Reject safely rather than partially mutating a large split.
 if jsonb_array_length(lines)>30 then raise sqlstate 'PT409' using message='Terlalu banyak alokasi batch. Pecah keranjang menjadi transaksi terpisah'; end if;
 perform public.sale_cart(p_id,lines,p_date);
 seq:=nextval('public.phase9_receipt_seq');
 insert into public.pos_receipts(id,code,actor_id,sold_on,store_name,payment_method,payment_reference,total,amount_received,change,items,request_payload)
 values(p_id,'POS-'||repeat('0',greatest(0,8-length(seq::text)))||seq::text,auth.uid(),p_date,p_store,p_method,coalesce(p_reference,''),total,paid,paid-total,snapshot,payload);
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),'POS_CHECKOUT',p_id::text,'Transaksi POS selesai');
 return p_id;
end $$;
alter function public.sale_cart(uuid,jsonb,date) rename to phase9_legacy_sale_cart;
revoke all on function public.phase9_legacy_sale_cart(uuid,jsonb,date) from public,anon,authenticated;
create function public.sale_cart(p_receipt uuid,p_items jsonb,p_date date) returns uuid
language plpgsql security definer set search_path='' as $$
declare item record; price numeric;
begin
 if auth.uid() is null or public.auth_role() is null then raise insufficient_privilege; end if;
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) not between 1 and 30 then raise check_violation; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_receipt::text,1));
 -- Legacy replay is validated by the original RPC, against the original sales snapshots.
 if not exists(select 1 from public.sale_receipt_lines where receipt_id=p_receipt) then
  perform 1 from public.products where id in(select (x->>'product_id')::uuid from jsonb_array_elements(p_items) x) order by id for update;
  for item in select * from jsonb_to_recordset(p_items) as x(product_id uuid,unit_price numeric) loop
   select sell_price into price from public.product_prices where product_id=item.product_id for share;
   if price is null or item.unit_price is distinct from price then raise sqlstate 'PT409' using message='Harga berubah atau tidak tersedia. Periksa harga produk'; end if;
  end loop;
 end if;
 return public.phase9_legacy_sale_cart(p_receipt,p_items,p_date);
end $$;
revoke all on function public.sale_cart(uuid,jsonb,date) from public,anon,authenticated;
grant execute on function public.sale_cart(uuid,jsonb,date) to authenticated;
create function public.phase9_sale_price_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare price numeric;
begin
 if not exists(select 1 from public.products where id=new.product_id and is_active) then raise check_violation; end if;
 select sell_price into price from public.product_prices where product_id=new.product_id for share;
 if price is null or price is distinct from new.unit_price then raise sqlstate 'PT409' using message='Harga jual berubah atau tidak sah'; end if;
 return new;
end $$;
create trigger phase9_sale_price_guard before insert on public.sales for each row execute function public.phase9_sale_price_guard();
revoke all on function public.phase9_sale_price_guard() from public,anon,authenticated;
create function public.pos_receipt_status(p_ids uuid[]) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if public.auth_role() is null then raise insufficient_privilege; end if;
 if coalesce(cardinality(p_ids),0) not between 1 and 100 then raise invalid_parameter_value; end if;
 return coalesce((select jsonb_object_agg(r.id::text,
  case when not exists(select 1 from public.sale_receipt_lines l where l.receipt_id=r.id) then 'unknown'
  when not exists(select 1 from public.sale_receipt_lines l join public.sales s on s.id=l.sale_id where l.receipt_id=r.id) then 'voided'
  when exists(select 1 from public.sale_receipt_lines l left join public.sales s on s.id=l.sale_id where l.receipt_id=r.id and s.id is null) then 'partially_voided'
  else 'posted' end)
 from public.pos_receipts r where r.id=any(p_ids) and (public.is_manager() or r.actor_id=auth.uid())),'{}'::jsonb);
end $$;
revoke all on function public.pos_receipt_status(uuid[]) from public,anon,authenticated;
grant execute on function public.pos_receipt_status(uuid[]) to authenticated;
revoke all on function public.pos_checkout(uuid,jsonb,numeric,text,numeric,text,date,text) from public,anon,authenticated;
grant execute on function public.pos_checkout(uuid,jsonb,numeric,text,numeric,text,date,text) to authenticated;
revoke all on sequence public.phase9_receipt_seq from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
