-- Review draft only. No dependency on migrations 014 or 015.
begin;
-- NO-GO: uniqueness across sku, qr_code and retail barcode is not yet enforced atomically.
do $$ begin raise exception 'NO-GO: cross-namespace identifier uniqueness requires review'; end $$;

create table public.product_retail_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  barcode text not null unique check (barcode ~ '^[0-9]{8,14}$'),
  created_at timestamptz not null default now()
);
alter table public.product_retail_barcodes enable row level security;
revoke all on public.product_retail_barcodes from public, anon, authenticated;
grant select on public.product_retail_barcodes to authenticated;
grant insert (product_id,barcode), update (barcode), delete on public.product_retail_barcodes to authenticated;
create policy product_retail_barcodes_read on public.product_retail_barcodes for select to authenticated using (true);
create policy product_retail_barcodes_write on public.product_retail_barcodes for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
notify pgrst, 'reload schema';
commit;
