-- Manual stock-in: one transaction for batch, inventory and optional selling price.
begin;
create table public.manual_stock_receipts(
 id uuid primary key references public.stock_movements(id),actor_id uuid not null references public.profiles(id),
 payload jsonb not null,batch_id uuid not null references public.product_batches(id),created_at timestamptz not null default now()
);
alter table public.manual_stock_receipts enable row level security;
revoke all on public.manual_stock_receipts from public,anon,authenticated;
create function public.manual_stock_in(p_id uuid,p_product uuid,p_qty int,p_expiry date,p_reason text,p_price numeric default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare prior public.manual_stock_receipts; payload jsonb; batch uuid;
begin
 if auth.uid() is null or public.is_manager() is not true then raise insufficient_privilege; end if;
 if p_id is null or p_product is null or p_qty is null or p_qty not between 1 and 100000 or p_expiry is null
 or length(btrim(coalesce(p_reason,''))) not between 1 and 240 or (p_price is not null and (p_price::text in ('NaN','Infinity','-Infinity') or p_price<0 or p_price<>round(p_price,2))) then raise check_violation; end if;
 payload:=jsonb_build_object('product',p_product,'qty',p_qty,'expiry',p_expiry,'reason',p_reason,'price',p_price);
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into prior from public.manual_stock_receipts where id=p_id;
 if found then
  if prior.actor_id=auth.uid() and prior.payload=payload then return prior.id; end if;
  raise sqlstate 'PT409' using message='Kunci stock-in sudah digunakan untuk data berbeda';
 end if;
 if p_expiry<(now() at time zone 'Asia/Jakarta')::date then raise check_violation; end if;
 perform 1 from public.products where id=p_product and is_active for update;
 if not found then raise foreign_key_violation; end if;
 insert into public.product_batches(product_id,batch_code,expiry_date) values(p_product,null,p_expiry) returning id into batch;
 perform public.inventory_transaction(p_id,'in',p_product,p_qty,batch,p_reason);
 if p_price is not null then
  insert into public.product_prices(product_id,sell_price) values(p_product,p_price)
  on conflict(product_id) do update set sell_price=excluded.sell_price;
 end if;
 insert into public.manual_stock_receipts(id,actor_id,payload,batch_id) values(p_id,auth.uid(),payload,batch);
 return p_id;
end $$;
revoke all on function public.manual_stock_in(uuid,uuid,int,date,text,numeric) from public,anon,authenticated;
grant execute on function public.manual_stock_in(uuid,uuid,int,date,text,numeric) to authenticated;
notify pgrst,'reload schema';
commit;
