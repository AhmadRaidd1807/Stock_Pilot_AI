-- StockPilot AI – Tahap 2: skema, trigger, dan RLS (jalankan sekali di Supabase SQL Editor)
create type app_role as enum ('owner', 'admin', 'staf');
create type movement_type as enum ('in', 'out', 'adjustment');
create type po_status as enum ('draft', 'approved', 'rejected');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text,
  role app_role not null default 'staf',
  created_at timestamptz not null default now()
);
create table suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null, contact text,
  lead_time_days int not null default 3, moq int not null default 1,
  created_at timestamptz not null default now()
);
create table products (
  id uuid primary key default gen_random_uuid(),
  sku text unique not null, name text not null, category text, unit text not null default 'pcs',
  supplier_id uuid references suppliers on delete set null,
  buy_price numeric(14,2) not null default 0,
  min_stock int not null default 0,
  stock int not null default 0 check (stock >= 0),
  qr_code text unique,
  created_at timestamptz not null default now()
);
create table product_batches (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  batch_code text not null, expiry_date date not null, qty int not null default 0 check (qty >= 0)
);
create table stock_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products,
  batch_id uuid references product_batches,
  type movement_type not null,
  qty int not null check (qty <> 0),          -- in/out: positif; adjustment: boleh negatif
  reason text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create table sales (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products,
  qty int not null check (qty > 0),
  unit_price numeric(14,2) not null default 0,
  sold_on date not null default current_date,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create sequence po_seq;
create table purchase_orders (
  id uuid primary key default gen_random_uuid(),
  code text unique not null default ('PO-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('po_seq')::text, 3, '0')),
  supplier_id uuid references suppliers,
  status po_status not null default 'draft',
  reason text,
  created_by uuid default auth.uid(),
  created_by_ai boolean not null default false,
  approved_by uuid references profiles, decided_at timestamptz,
  created_at timestamptz not null default now()
);
create table purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders on delete cascade,
  product_id uuid not null references products,
  qty int not null check (qty > 0), unit_cost numeric(14,2) not null default 0
);
create table audit_logs (
  id bigint generated always as identity primary key,
  actor_id uuid, actor_label text, action text not null, entity text, description text,
  result text not null default 'success',
  created_at timestamptz not null default now()
);

-- Helper peran (security definer agar tidak rekursif dengan RLS profiles)
create function public.auth_role() returns app_role language sql stable security definer set search_path = public
as $$ select role from public.profiles where id = auth.uid() $$;
create function public.is_manager() returns boolean language sql stable security definer set search_path = public
as $$ select coalesce(public.auth_role() in ('owner', 'admin'), false) $$;

-- Profil otomatis saat user dibuat (peran awal: staf)
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.profiles (id, full_name) values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)));
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

-- Pergerakan stok memperbarui stok produk dan menulis audit log
create function public.apply_stock_movement() returns trigger language plpgsql security definer set search_path = public
as $$ declare delta int; begin
  delta := case new.type when 'in' then new.qty when 'out' then -new.qty else new.qty end;
  update public.products set stock = stock + delta where id = new.product_id;
  insert into public.audit_logs (actor_id, actor_label, action, entity, description)
  values (new.created_by, (select full_name from public.profiles where id = new.created_by),
          'STOCK_' || upper(new.type::text), (select name from public.products where id = new.product_id), 'Perubahan stok ' || delta);
  return new;
end $$;
create trigger trg_stock_movement after insert on stock_movements for each row execute function apply_stock_movement();

-- Penjualan otomatis menjadi stok keluar
create function public.sale_to_movement() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.stock_movements (product_id, type, qty, reason, created_by) values (new.product_id, 'out', new.qty, 'Penjualan', new.created_by);
  return new;
end $$;
create trigger trg_sale_movement after insert on sales for each row execute function sale_to_movement();

-- Hanya Owner yang boleh memutuskan PO (berlaku juga untuk service role/AI); keputusan masuk audit log
create function public.guard_po_decision() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  if new.status is distinct from old.status then
    if old.status <> 'draft' then raise exception 'PO yang sudah diputuskan tidak dapat diubah'; end if;
    if public.auth_role() is distinct from 'owner' then raise exception 'Hanya Owner yang dapat menyetujui atau menolak PO'; end if;
    new.approved_by := auth.uid(); new.decided_at := now();
    insert into public.audit_logs (actor_id, actor_label, action, entity, description, result)
    values (auth.uid(), (select full_name from public.profiles where id = auth.uid()),
            case new.status when 'approved' then 'APPROVE_PO' else 'REJECT_PO' end, new.code, 'Keputusan atas ' || new.code,
            case new.status when 'approved' then 'success' else 'rejected' end);
  end if;
  return new;
end $$;
create trigger trg_po_decision before update on purchase_orders for each row execute function guard_po_decision();
create function public.log_po_created() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  insert into public.audit_logs (actor_id, actor_label, action, entity, description, result)
  values (new.created_by, case when new.created_by_ai then 'StockPilot AI' else (select full_name from public.profiles where id = new.created_by) end,
          'CREATE_PO_DRAFT', new.code, 'Draft PO dibuat', 'pending');
  return new;
end $$;
create trigger trg_po_created after insert on purchase_orders for each row execute function log_po_created();

-- Row Level Security
alter table profiles enable row level security;
alter table suppliers enable row level security;
alter table products enable row level security;
alter table product_batches enable row level security;
alter table stock_movements enable row level security;
alter table sales enable row level security;
alter table purchase_orders enable row level security;
alter table purchase_order_items enable row level security;
alter table audit_logs enable row level security;

create policy profiles_select on profiles for select to authenticated using (id = auth.uid() or public.is_manager());
create policy profiles_update on profiles for update to authenticated using (public.auth_role() = 'owner') with check (public.auth_role() = 'owner');

create policy suppliers_read on suppliers for select to authenticated using (true);
create policy suppliers_write on suppliers for all to authenticated using (public.is_manager()) with check (public.is_manager());
create policy products_read on products for select to authenticated using (true);
create policy products_write on products for all to authenticated using (public.is_manager()) with check (public.is_manager());
create policy batches_read on product_batches for select to authenticated using (true);
create policy batches_write on product_batches for all to authenticated using (public.is_manager()) with check (public.is_manager());

create policy movements_read on stock_movements for select to authenticated using (true);
create policy movements_insert on stock_movements for insert to authenticated
  with check (created_by = auth.uid() and (type <> 'adjustment' or public.is_manager()));
create policy sales_read on sales for select to authenticated using (true);
create policy sales_insert on sales for insert to authenticated with check (created_by = auth.uid());

create policy po_read on purchase_orders for select to authenticated using (public.is_manager());
create policy po_insert on purchase_orders for insert to authenticated with check (public.is_manager() and status = 'draft');
create policy po_update_owner on purchase_orders for update to authenticated using (public.auth_role() = 'owner') with check (public.auth_role() = 'owner');
create policy po_update_admin on purchase_orders for update to authenticated using (public.is_manager() and status = 'draft') with check (status = 'draft');
create policy poi_read on purchase_order_items for select to authenticated using (public.is_manager());
create policy poi_write on purchase_order_items for all to authenticated
  using (public.is_manager() and exists (select 1 from purchase_orders po where po.id = po_id and po.status = 'draft'))
  with check (public.is_manager() and exists (select 1 from purchase_orders po where po.id = po_id and po.status = 'draft'));

create policy audit_read on audit_logs for select to authenticated using (public.is_manager());
revoke insert, update, delete on audit_logs from authenticated, anon;

-- Grants eksplisit: project Supabase baru tidak selalu memberi SELECT otomatis ke authenticated.
revoke all on profiles, suppliers, products, product_batches, stock_movements, sales,
  purchase_orders, purchase_order_items, audit_logs from anon;
grant select on profiles, suppliers, products, product_batches, stock_movements, sales,
  purchase_orders, purchase_order_items, audit_logs to authenticated;
grant insert, update on purchase_orders, purchase_order_items to authenticated;
grant usage, select on sequence po_seq to authenticated;
