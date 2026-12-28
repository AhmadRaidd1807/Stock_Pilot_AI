-- Harga jual per produk. Tabel terpisah supaya aturan harga beli (010-012) tidak berubah.
-- Jalankan sekali di SQL Editor.
begin;
create table public.product_prices (
  product_id uuid primary key references public.products(id) on delete cascade,
  sell_price numeric(14,2) not null check (sell_price >= 0)
);
alter table public.product_prices enable row level security;
revoke all on public.product_prices from public, anon, authenticated;
grant select, insert, update on public.product_prices to authenticated;
grant all on public.product_prices to service_role;
-- Semua pengguna toko boleh melihat harga jual; hanya Owner/Admin yang boleh mengubah.
create policy product_prices_read on public.product_prices for select to authenticated using (public.auth_role() is not null);
create policy product_prices_insert on public.product_prices for insert to authenticated with check (public.is_manager());
create policy product_prices_update on public.product_prices for update to authenticated using (public.is_manager()) with check (public.is_manager());
notify pgrst, 'reload schema';
commit;