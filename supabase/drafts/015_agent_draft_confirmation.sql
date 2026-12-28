-- Draft for review. Depends on migrations 004, 008, 009 and the existing lockdown.
-- Review and validate independently. No dependency on migration 014.
begin;

-- NO-GO: authenticated callers can forge agent_runs and invoke this RPC with
-- arbitrary preview items and budget. A trusted preview boundary is required.
-- This guard intentionally aborts the transaction until the design is fixed.
do $$ begin
  raise exception 'NO-GO: preview authorization is not verified';
end $$;


alter table public.purchase_orders add column action_uuid uuid;

create function public.confirm_agent_draft(
    p_run uuid, p_supplier uuid, p_action uuid, p_budget numeric, p_items jsonb
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    existing public.purchase_orders;
    product public.products;
    order_id uuid;
    order_code text;
    item jsonb;
    amount int;
    supplier_moq int;
    total numeric := 0;
    prior_total numeric;
begin
    if public.is_manager() is not true or auth.uid() is null then
        raise insufficient_privilege;
    end if;
    if p_run is null or p_supplier is null or p_action is distinct from p_run then
        raise check_violation;
    end if;
    -- Serialize confirmations per run; the unique index also protects each run/supplier.
    perform 1 from public.agent_runs
     where id=p_run and user_id=auth.uid() and status in ('completed','waiting_approval') for update;
    if not found then raise insufficient_privilege; end if;
    -- Coordinate with existing create_po_draft callers for this supplier.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(p_supplier::text));
    select * into existing from public.purchase_orders where run_id=p_run and supplier_id=p_supplier;
    if found then
        if existing.action_uuid is distinct from p_action then raise sqlstate 'PT409'; end if;
        return pg_catalog.jsonb_build_object('id',existing.id,'code',existing.code,'supplier_id',p_supplier,
            'status',existing.status,'action_uuid',existing.action_uuid);
    end if;

    if pg_catalog.jsonb_typeof(p_items) is distinct from 'array' then raise check_violation; end if;
    if pg_catalog.jsonb_array_length(p_items) not between 1 and 20
        or (select count(distinct v->>'product_id') from pg_catalog.jsonb_array_elements(p_items) v)
            <> pg_catalog.jsonb_array_length(p_items)
        or (p_budget is not null and not (p_budget between 0 and 999999999999.99 and p_budget=pg_catalog.round(p_budget,2))) then
        raise check_violation;
    end if;
    select moq into supplier_moq from public.suppliers where id=p_supplier for share;
    if supplier_moq is null then raise sqlstate 'PT409'; end if;
    -- Read and lock the product snapshot in stable order before calculating the draft.
    for item in select v from pg_catalog.jsonb_array_elements(p_items) v order by v->>'product_id' loop
        select * into product from public.products where id=(item->>'product_id')::uuid for share;
        amount := (item->>'quantity')::int;
        if not found or product.supplier_id is distinct from p_supplier
          or product.stock is distinct from (item->>'stock')::int
          or product.min_stock is distinct from (item->>'minimum')::int
          or product.buy_price is distinct from (item->>'unit_cost')::numeric
          or supplier_moq is distinct from (item->>'moq')::int
          or amount is null or amount not between supplier_moq and 100000
          or item->>'basis' is null or item->>'basis' not in ('user_quantity','minimum_stock_gap')
          or (item->>'basis'='minimum_stock_gap' and
               (product.stock>=product.min_stock or amount<>greatest(product.min_stock-product.stock,supplier_moq))) then
            raise sqlstate 'PT409';
        end if;
        if exists (
            select 1 from public.po_outstanding where product_id=product.id
                  and (remaining>0 or proposed>0 or awaiting_order>0)
        ) then raise sqlstate 'PT409'; end if;
        total := total+amount*product.buy_price;
    end loop;
    select coalesce(sum(i.qty*i.unit_cost),0) into prior_total
        from public.purchase_order_items i join public.purchase_orders o on o.id=i.po_id
        where o.run_id=p_run and o.action_uuid=p_action;
    if p_budget is not null and prior_total+total>p_budget then raise sqlstate 'PT409'; end if;

    insert into public.purchase_orders (supplier_id,reason,created_by_ai,run_id,action_uuid)
        values (p_supplier,'Preview agen ditinjau dan dikonfirmasi pengguna.',true,p_run,p_action)
        returning id,code into order_id,order_code;
    insert into public.purchase_order_items (po_id,product_id,qty,unit_cost,stock_snapshot,catalog_cost_snapshot)
      select order_id,p.id,(v->>'quantity')::int,p.buy_price,p.stock,p.buy_price
      from pg_catalog.jsonb_array_elements(p_items) v
      join public.products p on p.id=(v->>'product_id')::uuid;
    update public.agent_runs set status='waiting_approval' where id=p_run and status='completed';
    return pg_catalog.jsonb_build_object('id',order_id,'code',order_code,'supplier_id',p_supplier,
        'status','draft','action_uuid',p_action);
end;
$$;

revoke all on function public.confirm_agent_draft(uuid,uuid,uuid,numeric,jsonb) from public,anon,authenticated;
grant execute on function public.confirm_agent_draft(uuid,uuid,uuid,numeric,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
