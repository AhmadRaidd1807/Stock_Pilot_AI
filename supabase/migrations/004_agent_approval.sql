-- Agen AI dan approval PO. Jalankan sekali setelah 001-003, sesudah direview tim.
begin;

create table public.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles,
  instruction text not null check (length(instruction) between 1 and 1000),
  mode text not null check (mode in ('llm', 'simulasi')),
  status text not null default 'running' check (status in ('running', 'waiting_approval', 'completed', 'failed')),
  plan jsonb not null default '[]',
  steps jsonb not null default '[]',
  answer text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
alter table public.agent_runs enable row level security;
revoke all on public.agent_runs from anon;
grant select, insert, update on public.agent_runs to authenticated;
create policy runs_read on public.agent_runs for select to authenticated using (public.is_manager());
create policy runs_insert on public.agent_runs for insert to authenticated with check (public.is_manager() and user_id = auth.uid());
create policy runs_update on public.agent_runs for update to authenticated
  using (public.is_manager() and user_id = auth.uid() and status = 'running') with check (user_id = auth.uid());

alter table public.purchase_orders
  add column run_id uuid references public.agent_runs,
  add column needs_review boolean not null default false,
  add column review_note text,
  add column decision_note text;
alter table public.purchase_order_items add column stock_snapshot int;
create unique index po_once_per_run on public.purchase_orders (run_id, supplier_id) where run_id is not null;

create function public.log_agent_run() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  if new.status is distinct from old.status then
    insert into public.audit_logs (actor_id, actor_label, action, entity, description, result)
    values (new.user_id, 'StockPilot AI', 'AGENT_RUN', 'Tugas agen', 'Menjalankan instruksi: ' || left(new.instruction, 160),
            case new.status when 'failed' then 'failed' when 'waiting_approval' then 'pending' else 'success' end);
  end if;
  return new;
end $$;
create trigger trg_agent_run after update on public.agent_runs for each row execute function public.log_agent_run();

create function public.log_po_review() returns trigger language plpgsql security definer set search_path = public
as $$ begin
  if new.needs_review and not old.needs_review then
    insert into public.audit_logs (actor_id, actor_label, action, entity, description, result)
    values (auth.uid(), (select full_name from public.profiles where id = auth.uid()),
            'PO_NEEDS_REVIEW', new.code, new.review_note, 'pending');
  end if;
  return new;
end $$;
create trigger trg_po_review after update on public.purchase_orders for each row execute function public.log_po_review();

-- Draft PO dibuat atomik. Harga diambil dari database, bukan dari model AI.
create function public.create_po_draft(p_run uuid, p_supplier uuid, p_reason text, p_items jsonb)
returns text language plpgsql security invoker set search_path = public
as $$
declare
  po_id uuid; po_code text; item jsonb; prod public.products; amount int;
begin
  if not public.is_manager() then raise exception 'Hanya Owner atau Admin yang dapat membuat draft PO'; end if;
  perform pg_advisory_xact_lock(hashtext(p_supplier::text));
  select code into po_code from public.purchase_orders where run_id = p_run and supplier_id = p_supplier;
  if found then return po_code; end if;
  if coalesce(jsonb_array_length(p_items), 0) = 0 then raise exception 'Draft PO tidak boleh kosong'; end if;
  insert into public.purchase_orders (supplier_id, reason, created_by_ai, run_id)
    values (p_supplier, p_reason, true, p_run) returning id, code into po_id, po_code;
  for item in select * from jsonb_array_elements(p_items) loop
    select * into prod from public.products where id = (item->>'product_id')::uuid;
    amount := (item->>'qty')::int;
    if prod.id is null or prod.supplier_id is distinct from p_supplier then raise exception 'Barang tidak cocok dengan supplier'; end if;
    if amount is null or amount < 1 or amount > 100000 then raise exception 'Jumlah pesanan tidak wajar'; end if;
    if exists (select 1 from public.purchase_order_items i join public.purchase_orders o on o.id = i.po_id
               where i.product_id = prod.id and o.status = 'draft') then
      raise exception '% sudah ada di draft PO lain', prod.name;
    end if;
    insert into public.purchase_order_items (po_id, product_id, qty, unit_cost, stock_snapshot)
      values (po_id, prod.id, amount, prod.buy_price, prod.stock);
  end loop;
  return po_code;
end $$;

-- Keputusan Owner. Data divalidasi ulang sebelum disetujui.
create function public.decide_po(p_po uuid, p_approve boolean, p_note text, p_expected_total numeric)
returns text language plpgsql security invoker set search_path = public
as $$
declare
  po public.purchase_orders; problem text;
begin
  if public.auth_role() is distinct from 'owner' then raise exception 'Hanya Owner yang dapat menyetujui atau menolak PO'; end if;
  select * into po from public.purchase_orders where id = p_po for update;
  if not found then raise exception 'PO tidak ditemukan'; end if;
  if po.status <> 'draft' then raise exception 'PO ini sudah diputuskan'; end if;
  if not p_approve then
    if length(trim(coalesce(p_note, ''))) = 0 then raise exception 'Alasan penolakan wajib diisi'; end if;
    update public.purchase_orders set status = 'rejected', decision_note = trim(p_note) where id = p_po;
    return 'rejected';
  end if;
  select string_agg(p.name || ': ' || concat_ws(', ',
           case when i.unit_cost <> p.buy_price then 'harga berubah' end,
           case when p.supplier_id is distinct from po.supplier_id then 'supplier berubah' end,
           case when p.stock > i.stock_snapshot then 'stok sudah bertambah' end), '; ')
    into problem
    from public.purchase_order_items i join public.products p on p.id = i.product_id
    where i.po_id = p_po and (i.unit_cost <> p.buy_price or p.supplier_id is distinct from po.supplier_id or p.stock > i.stock_snapshot);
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
create function public.refresh_po(p_po uuid) returns text language plpgsql security invoker set search_path = public
as $$ begin
  if public.auth_role() is distinct from 'owner' then raise exception 'Hanya Owner yang dapat memperbarui draft'; end if;
  perform 1 from public.purchase_orders where id = p_po and status = 'draft' for update;
  if not found then raise exception 'Draft PO tidak tersedia'; end if;
  if exists (select 1 from public.purchase_order_items i join public.products p on p.id = i.product_id
             join public.purchase_orders o on o.id = i.po_id where o.id = p_po and p.supplier_id is distinct from o.supplier_id) then
    raise exception 'Supplier barang sudah berubah. Tolak draft ini lalu minta agen membuat yang baru';
  end if;
  update public.purchase_order_items i set unit_cost = p.buy_price, stock_snapshot = p.stock
    from public.products p where p.id = i.product_id and i.po_id = p_po;
  update public.purchase_orders set needs_review = false, review_note = null where id = p_po;
  return 'refreshed';
end $$;

revoke all on function public.create_po_draft(uuid, uuid, text, jsonb), public.decide_po(uuid, boolean, text, numeric), public.refresh_po(uuid) from public, anon;
grant execute on function public.create_po_draft(uuid, uuid, text, jsonb), public.decide_po(uuid, boolean, text, numeric), public.refresh_po(uuid) to authenticated;
commit;
