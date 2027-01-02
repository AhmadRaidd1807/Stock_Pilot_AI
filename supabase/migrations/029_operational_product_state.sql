-- Operational-only view extension; financial columns remain protected.
begin;
grant select(category_id,is_active) on public.products to authenticated;
grant insert(is_active),update(is_active) on public.products to authenticated;
create or replace view public.inventory_products_operational with(security_invoker=true) as
 select p.id,p.sku,p.name,p.category,p.unit,p.supplier_id,p.min_stock,p.stock,p.qr_code,p.created_at,
 case when p.stock=0 then 'habis' when p.stock<=p.min_stock then 'rendah' else 'aman' end as stock_status,
 p.category_id,p.is_active,
 (select count(*) from public.product_batches b where b.product_id=p.id) as batch_count,
 case when exists(select 1 from public.product_batches b where b.product_id=p.id and b.qty>0 and b.expiry_date<(now() at time zone 'Asia/Jakarta')::date) then 'expired'
 when exists(select 1 from public.product_batches b where b.product_id=p.id and b.qty>0 and b.expiry_date between (now() at time zone 'Asia/Jakarta')::date and (now() at time zone 'Asia/Jakarta')::date+30) then 'expiring_30'
 when not exists(select 1 from public.product_batches b where b.product_id=p.id) then 'unbatched' else 'safe' end as expiration_status
 from public.products p;
grant select(category_id,is_active,batch_count,expiration_status) on public.inventory_products_operational to authenticated;
create function public.phase9_product_inventory(p_product uuid,p_days int) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if public.auth_role() is null then raise insufficient_privilege; end if;
 if p_days is null or p_days not between 0 and 365 then raise invalid_parameter_value; end if;
 return (select jsonb_build_object('batch_count',count(*),'batch_stock',coalesce(sum(qty),0),
 'expired_units',coalesce(sum(qty) filter(where expiry_date<(now() at time zone 'Asia/Jakarta')::date),0),
 'expiring_units',coalesce(sum(qty) filter(where expiry_date between (now() at time zone 'Asia/Jakarta')::date and (now() at time zone 'Asia/Jakarta')::date+p_days),0))
 from public.product_batches where product_id=p_product);
end $$;
revoke all on function public.phase9_product_inventory(uuid,int) from public,anon,authenticated;
grant execute on function public.phase9_product_inventory(uuid,int) to authenticated;
notify pgrst,'reload schema';
commit;
