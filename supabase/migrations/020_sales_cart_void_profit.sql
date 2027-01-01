-- Keranjang penjualan, batal penjualan, dan harga modal untuk laporan laba.
-- Butuh 005, 010, dan 012. Jalankan sekali di SQL Editor, coba dulu di project tes.
begin;

create table public.sale_receipt_lines (
  sale_id uuid primary key,
  receipt_id uuid not null,
  created_at timestamptz not null default now()
);
create index sale_receipt_lines_receipt on public.sale_receipt_lines(receipt_id);

-- Penjualan yang dibatalkan dipindah ke sini, jadi omzet dan analitik otomatis tidak menghitungnya.
create table public.sales_voided (
  sale_id uuid primary key,
  product_id uuid not null references public.products(id),
  batch_id uuid references public.product_batches(id),
  qty integer not null check (qty > 0),
  unit_price numeric(14,2) not null,
  sold_on date not null,
  sold_by uuid,
  sold_at timestamptz not null,
  voided_by uuid not null,
  voided_at timestamptz not null default now(),
  reason text not null
);

-- Harga modal dicatat saat penjualan terjadi. Penjualan lama tidak punya catatan ini.
create table public.sale_costs (
  sale_id uuid primary key references public.sales(id) on delete cascade,
  unit_cost numeric(14,2) not null check (unit_cost >= 0)
);

alter table public.sale_receipt_lines enable row level security;
alter table public.sales_voided enable row level security;
alter table public.sale_costs enable row level security;
revoke all on public.sale_receipt_lines, public.sales_voided, public.sale_costs from public, anon, authenticated;
grant select on public.sale_receipt_lines to authenticated;
create policy sale_receipt_read on public.sale_receipt_lines for select to authenticated
  using (public.auth_role() is not null);

create function public.record_sale_cost() returns trigger language plpgsql security definer set search_path='' as $$
begin
  insert into public.sale_costs(sale_id, unit_cost)
  select new.id, p.buy_price from public.products p where p.id = new.product_id;
  return new;
end $$;
create trigger sale_cost_snapshot after insert on public.sales for each row execute function public.record_sale_cost();

-- Kiriman ulang dari transaksi yang sudah dibatalkan tidak boleh hidup lagi.
create function public.guard_voided_sale() returns trigger language plpgsql security definer set search_path='' as $$
begin
  if exists(select 1 from public.sales_voided v where v.sale_id = new.id) then
    raise exception 'Transaksi ini sudah dibatalkan' using errcode = '23505';
  end if;
  return new;
end $$;
create trigger sale_not_voided before insert on public.sales for each row execute function public.guard_voided_sale();

-- Semua barang tersimpan, atau tidak sama sekali.
create function public.sale_cart(p_receipt uuid, p_items jsonb, p_date date)
returns uuid language plpgsql security definer set search_path='' as $$
declare item record; total integer; existing integer; matching integer;
begin
  if auth.uid() is null or public.auth_role() is null then raise insufficient_privilege; end if;
  if p_receipt is null or p_date is null or pg_catalog.jsonb_typeof(p_items) is distinct from 'array'
     or pg_catalog.jsonb_array_length(p_items) not between 1 and 30 then
    raise exception 'Keranjang tidak valid' using errcode = '23514';
  end if;
  total := pg_catalog.jsonb_array_length(p_items);
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_receipt::text, 1));
  select count(*), count(*) filter (where l.sale_id in
      (select (x->>'id')::uuid from pg_catalog.jsonb_array_elements(p_items) x))
    into existing, matching from public.sale_receipt_lines l where l.receipt_id = p_receipt;
  if existing > 0 and (existing <> total or matching <> total) then raise unique_violation; end if;
  -- Kunci produk dengan urutan tetap supaya dua kasir tidak saling mengunci.
  perform 1 from public.products p where p.id in
    (select (x->>'product_id')::uuid from pg_catalog.jsonb_array_elements(p_items) x)
    order by p.id for update;
  for item in select * from pg_catalog.jsonb_to_recordset(p_items)
      as t(id uuid, product_id uuid, batch_id uuid, qty integer, unit_price numeric) loop
    if existing = 0 and exists(select 1 from public.sales s where s.id = item.id) then raise unique_violation; end if;
    perform public.inventory_transaction(item.id, 'sale', item.product_id, item.qty, item.batch_id,
                                         null, item.unit_price, p_date);
    insert into public.sale_receipt_lines(sale_id, receipt_id) values (item.id, p_receipt)
      on conflict (sale_id) do nothing;
  end loop;
  return p_receipt;
end $$;

create function public.void_sale(p_sale uuid, p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid := auth.uid(); s public.sales; product uuid;
begin
  if actor is null or public.is_manager() is not true then raise insufficient_privilege; end if;
  if pg_catalog.length(pg_catalog.btrim(coalesce(p_reason, ''))) not between 1 and 200 then
    raise exception 'Alasan wajib diisi' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_sale::text, 0));
  if exists(select 1 from public.sales_voided v where v.sale_id = p_sale) then return p_sale; end if;
  select x.product_id into product from public.sales x where x.id = p_sale;
  if not found then raise foreign_key_violation; end if;
  perform 1 from public.products p where p.id = product for update;
  delete from public.sales x where x.id = p_sale returning * into s;
  insert into public.sales_voided(sale_id, product_id, batch_id, qty, unit_price, sold_on, sold_by, sold_at, voided_by, reason)
  values (s.id, s.product_id, s.batch_id, s.qty, s.unit_price, s.sold_on, s.created_by, s.created_at, actor, pg_catalog.btrim(p_reason));
  insert into public.stock_movements(product_id, batch_id, type, qty, reason, created_by)
  values (s.product_id, s.batch_id, 'in', s.qty, 'Batal penjualan ' || s.id, actor);
  insert into public.audit_logs(actor_id, actor_label, action, entity, description)
  values (actor, (select full_name from public.profiles where id = actor), 'SALE_VOIDED', s.id::text,
          'Batal ' || s.qty || ' unit: ' || pg_catalog.btrim(p_reason));
  return p_sale;
end $$;

create function public.manager_profit(p_start date, p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if auth.uid() is null or public.is_manager() is not true then raise insufficient_privilege; end if;
  if p_start is null or p_end is null or p_start > p_end or p_end - p_start > 89 then
    raise exception 'Periode tidak valid' using errcode = '22023';
  end if;
  return (select pg_catalog.jsonb_build_object(
    'lines', count(*),
    'lines_without_cost', count(*) filter (where c.sale_id is null),
    'revenue', coalesce(sum(s.qty * s.unit_price), 0)::text,
    'costed_revenue', coalesce(sum(s.qty * s.unit_price) filter (where c.sale_id is not null), 0)::text,
    'cost', coalesce(sum(s.qty * c.unit_cost), 0)::text)
    from public.sales s left join public.sale_costs c on c.sale_id = s.id
    where s.sold_on between p_start and p_end);
end $$;

revoke all on function public.record_sale_cost(), public.guard_voided_sale() from public, anon, authenticated;
revoke all on function public.sale_cart(uuid,jsonb,date), public.void_sale(uuid,text), public.manager_profit(date,date)
  from public, anon, authenticated;
grant execute on function public.sale_cart(uuid,jsonb,date), public.void_sale(uuid,text), public.manager_profit(date,date)
  to authenticated;
notify pgrst, 'reload schema';
commit;