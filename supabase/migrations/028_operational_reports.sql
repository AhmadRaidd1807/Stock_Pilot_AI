-- Manager-only operational dimensions. Revenue reads canonical active sales, not duplicate receipt totals.
begin;
create index phase9_receipts_date on public.po_receipts(created_at);
create function public.phase9_operational_report(p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare result jsonb;
begin
 if auth.uid() is null or public.is_manager() is not true then raise insufficient_privilege; end if;
 if p_start is null or p_end is null or p_end<p_start or p_end-p_start>89 then raise invalid_parameter_value; end if;
 select jsonb_build_object(
 'payments',coalesce((select jsonb_agg(to_jsonb(x)) from (
  select coalesce(r.payment_method,'legacy') method,count(distinct coalesce(l.receipt_id,s.id)) receipts,
   sum(s.qty) units,sum(s.qty*s.unit_price)::text revenue
  from public.sales s left join public.sale_receipt_lines l on l.sale_id=s.id
  left join public.pos_receipts r on r.id=l.receipt_id
  where s.sold_on between p_start and p_end group by coalesce(r.payment_method,'legacy') order by 1) x),'[]'::jsonb),
 'categories',coalesce((select jsonb_agg(to_jsonb(x)) from (
  select coalesce(c.name,p.category,'Tanpa Kategori') category,sum(s.qty) units,sum(s.qty*s.unit_price)::text revenue
  from public.sales s join public.products p on p.id=s.product_id left join public.product_categories c on c.id=p.category_id
  where s.sold_on between p_start and p_end group by coalesce(c.name,p.category,'Tanpa Kategori') order by sum(s.qty) desc) x),'[]'::jsonb),
 'receiving',coalesce((select jsonb_agg(to_jsonb(x)) from (
  select o.id,o.code,case when to_jsonb(o)->>'receiving_cancelled_at' is not null then 'cancelled' else o.fulfillment end as fulfillment,sum(r.qty) received,count(r.id) receipts
  from public.po_receipts r join public.purchase_order_items i on i.id=r.item_id join public.purchase_orders o on o.id=i.po_id
  where r.created_at>=(p_start::timestamp at time zone 'Asia/Jakarta') and r.created_at<((p_end+1)::timestamp at time zone 'Asia/Jakarta')
  group by o.id,o.code,o.fulfillment order by o.code) x),'[]'::jsonb)
 ) into result;
 return result;
end $$;
revoke all on function public.phase9_operational_report(date,date) from public,anon,authenticated;
grant execute on function public.phase9_operational_report(date,date) to authenticated;
notify pgrst,'reload schema';
commit;
