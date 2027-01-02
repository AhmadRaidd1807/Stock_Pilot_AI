-- Requires 001-021. This project-wide Data API gate assumes a dedicated Supabase project.
begin;
create table public.backend_gate(id integer primary key check(id=1), digest text not null);
alter table public.backend_gate enable row level security;
revoke all on public.backend_gate from public, anon, authenticated;
grant select,insert,update on public.backend_gate to service_role;

create schema if not exists stockpilot_private;
revoke all on schema stockpilot_private from public;
grant usage on schema stockpilot_private to anon,authenticated,service_role;
create function stockpilot_private.require_backend() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.role() = 'service_role' then return; end if;
  if auth.uid() is null or not exists (
    select 1 from public.backend_gate where id=1 and digest =
    encode(sha256(convert_to(current_setting('request.headers',true)::jsonb->>'x-stockpilot-backend','UTF8')), 'hex')
  ) then raise insufficient_privilege; end if;
end $$;
do $$
begin
  if exists(select from pg_roles where rolname='authenticator' and
            exists(select from unnest(rolconfig) v where v like 'pgrst.db_pre_request=%')) then
    raise exception 'Existing pre-request hook detected. Combine hooks before installing.';
  end if;
end $$;
alter role authenticator set pgrst.db_pre_request = 'stockpilot_private.require_backend';

alter table public.profiles add column disabled boolean not null default false,
  add column modified_by uuid;
grant select,update on public.profiles to service_role;
grant select,delete on public.products,public.audit_logs to service_role;

create or replace function public.auth_role() returns public.app_role
language sql stable security definer set search_path='' as $$
 select p.role from public.profiles p join auth.users u on u.id=p.id
 where p.id=auth.uid() and not p.disabled and (u.banned_until is null or u.banned_until<=now())
$$;
create or replace function public.inactive_staff_ids() returns setof uuid
language plpgsql stable security definer set search_path='' as $$
begin
 if public.is_manager() is not true then raise insufficient_privilege; end if;
 return query select p.id from public.profiles p join auth.users u on u.id=p.id
 where (public.auth_role()='owner' or p.role='staf') and (p.disabled or u.banned_until>now());
end $$;

-- Only server-provided app_metadata may request a role at provisioning.
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path='' as $$
declare creator uuid; requested public.app_role := 'staf';
begin
 if new.raw_app_meta_data ? 'stockpilot_role' then
   creator := (new.raw_app_meta_data->>'stockpilot_staff_creator')::uuid;
   perform 1 from public.profiles where id=creator and role='owner' and not disabled for share;
   if not found then raise insufficient_privilege; end if;
   requested := (new.raw_app_meta_data->>'stockpilot_role')::public.app_role;
   insert into public.audit_logs(actor_id,action,entity,description)
   values(creator,'ACCOUNT_CREATED',new.id::text,requested::text);
 end if;
 insert into public.profiles(id,full_name,role) values(new.id,
   coalesce(new.raw_user_meta_data->>'full_name',split_part(new.email,'@',1)),requested);
 return new;
end $$;

create function stockpilot_private.profile_change() returns trigger
language plpgsql security definer set search_path='' as $$
declare actor public.app_role;
begin
 if new.modified_by is null then return new; end if;
 select role into actor from public.profiles where id=new.modified_by and not disabled for share;
 if actor is null or (actor<>'owner' and
   (actor<>'admin' or old.role<>'staf' or new.role<>'staf')) then raise insufficient_privilege; end if;
 insert into public.audit_logs(actor_id,action,entity,description)
 values(new.modified_by,'ACCOUNT_UPDATED',new.id::text,
        actor::text||': '||old.role::text||' -> '||new.role::text||', disabled='||new.disabled::text);
 new.modified_by := null;
 return new;
end $$;
create trigger account_change before update on public.profiles
for each row execute function stockpilot_private.profile_change();

create table public.stock_assignments(
 id uuid primary key default gen_random_uuid(),
 staff_id uuid not null references public.profiles on delete cascade,
 product_id uuid not null references public.products on delete cascade,
 assigned_by uuid not null, assigned_role public.app_role not null check(assigned_role in ('admin','owner')),
 assigned_at timestamptz not null, unique(staff_id,product_id)
);
create table public.stock_counts(
 id uuid primary key default gen_random_uuid(),
 product_id uuid not null references public.products,
 expected_stock integer not null check(expected_stock>=0),
 physical_stock integer not null check(physical_stock>=0),
 reason text not null check(length(btrim(reason)) between 1 and 500),
 submitted_by uuid not null, submitted_role public.app_role not null, submitted_at timestamptz not null,
 status text not null default 'pending' check(status in ('pending','approved','rejected')),
 reviewed_by uuid, reviewed_role public.app_role, reviewed_at timestamptz, batch_id uuid references public.product_batches
);
create unique index one_pending_count on public.stock_counts(product_id) where status='pending';
alter table public.stock_assignments enable row level security;
alter table public.stock_counts enable row level security;
revoke all on public.stock_assignments,public.stock_counts from public,anon,authenticated;
grant select,insert,delete on public.stock_assignments to service_role;
grant select,insert,update on public.stock_counts to service_role;
grant select on public.stock_assignments to authenticated;
create policy own_assignments on public.stock_assignments for select to authenticated
 using (staff_id=auth.uid() and public.auth_role()='staf');
create view public.assigned_products with(security_invoker=true) as
 select a.staff_id,p.id,p.sku,p.name,p.stock,p.stock_status,p.category,p.supplier_id,p.created_at
 from public.stock_assignments a join public.inventory_products_operational p on p.id=a.product_id;
revoke all on public.assigned_products from public,anon,authenticated;
grant select on public.assigned_products to authenticated;

create function stockpilot_private.validate_assignment() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.profiles where id=new.staff_id and role='staf' and not disabled for share;
 if not found then raise insufficient_privilege; end if;
 perform 1 from public.profiles where id=new.assigned_by and role=new.assigned_role and not disabled for share;
 if not found then raise insufficient_privilege; end if;
 return new;
end $$;
create trigger check_assignment before insert on public.stock_assignments
for each row execute function stockpilot_private.validate_assignment();

create function stockpilot_private.process_count() returns trigger
language plpgsql security definer set search_path='' as $$
declare who uuid; actor public.app_role; stamp timestamptz; balance integer; delta integer;
begin
 if tg_op='INSERT' then
   who:=new.submitted_by; actor:=new.submitted_role; stamp:=new.submitted_at;
   if new.status<>'pending' then raise insufficient_privilege; end if;
   if actor='staf' then
     perform 1 from public.stock_assignments where staff_id=who and product_id=new.product_id for share;
     if not found then raise insufficient_privilege; end if;
   end if;
 else
   who:=new.reviewed_by; actor:=new.reviewed_role; stamp:=new.reviewed_at;
   if old.status<>'pending' or new.status='pending' or actor not in ('admin','owner')
     or (actor='admin' and who=old.submitted_by) then raise insufficient_privilege; end if;
 end if;
 perform 1 from public.profiles where id=who and role=actor and not disabled for share;
 if not found or stamp is null then raise insufficient_privilege; end if;
 if new.status<>'rejected' then
   select stock into balance from public.products where id=new.product_id for update;
   if balance is distinct from new.expected_stock then raise exception 'Stock changed' using errcode='PT409'; end if;
 end if;
 delta:=new.physical_stock-new.expected_stock;
 if new.status='approved' and delta<>0 then
   -- Existing apply_stock_movement locks and validates the batch and updates the ledger.
   insert into public.stock_movements(product_id,batch_id,type,qty,reason,created_by,created_at)
   values(new.product_id,new.batch_id,'adjustment',delta,new.reason,who,stamp);
 end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description,created_at)
 values(who,(select full_name from public.profiles where id=who),
   'COUNT_'||upper(new.status),new.id::text,
   actor::text||' product='||new.product_id||' physical='||new.physical_stock||' delta='||delta,stamp);
 return new;
end $$;
create trigger process_count before insert or update on public.stock_counts
for each row execute function stockpilot_private.process_count();
notify pgrst,'reload schema';
notify pgrst,'reload config';
commit;
