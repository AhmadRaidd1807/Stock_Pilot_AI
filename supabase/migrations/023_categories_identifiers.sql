-- Phase 9.1 additive categories and atomic identifiers. Review/apply on disposable DB first.
begin;
create sequence public.phase9_category_seq;
create sequence public.phase9_sku_seq;
create sequence public.phase9_batch_seq;
create function public.phase9_category_code() returns text language sql volatile set search_path='' as $$
 select 'CAT-'||repeat('0',greatest(0,4-length(n::text)))||n::text from (select nextval('public.phase9_category_seq') n) seq
$$;
create table public.product_categories (
 id uuid primary key default gen_random_uuid(),
 code text not null unique default public.phase9_category_code(),
 name text not null check(length(btrim(name)) between 1 and 120),
 description text not null default '' check(length(description)<=1000),
 is_active boolean not null default true,
 created_at timestamptz not null default now(),updated_at timestamptz not null default now(),
 created_by uuid references public.profiles(id) default auth.uid()
);
create unique index category_normalized_name on public.product_categories(lower(regexp_replace(btrim(name),'\s+',' ','g')));
alter table public.product_categories enable row level security;
revoke all on public.product_categories from public,anon,authenticated;
grant select on public.product_categories to authenticated;
grant insert(name,description),update(name,description,is_active) on public.product_categories to authenticated;
grant usage on sequence public.phase9_category_seq to authenticated;
create policy category_read on public.product_categories for select to authenticated using(public.auth_role() is not null);
create policy category_insert on public.product_categories for insert to authenticated with check(public.is_manager());
create policy category_update on public.product_categories for update to authenticated using(public.is_manager()) with check(public.is_manager());
alter table public.products add column category_id uuid references public.product_categories(id);
insert into public.product_categories(name)
 select min(regexp_replace(btrim(category),'\s+',' ','g')) from public.products
 where nullif(btrim(category),'') is not null group by lower(regexp_replace(btrim(category),'\s+',' ','g'));
update public.products p set category_id=c.id from public.product_categories c
 where lower(regexp_replace(btrim(p.category),'\s+',' ','g'))=lower(c.name);
create index product_category_id on public.products(category_id);
-- Reserve all historical strings without changing old duplicate codes. Every NEW batch code is globally reserved atomically.
create table public.batch_code_reservations(code text primary key);
alter table public.batch_code_reservations enable row level security;
revoke all on public.batch_code_reservations from public,anon,authenticated;
insert into public.batch_code_reservations(code) select distinct batch_code from public.product_batches;
create function public.phase9_identifiers() returns trigger language plpgsql security definer set search_path='' as $$
declare c public.product_categories; generated text; num bigint;
begin
 if tg_table_name='products' then
  if tg_op='INSERT' and nullif(btrim(new.sku),'') is null then
   loop
    num:=nextval('public.phase9_sku_seq'); generated:='SKU-'||repeat('0',greatest(0,6-length(num::text)))||num::text;
    exit when not exists(select 1 from public.products where sku=generated or qr_code=generated);
   end loop;
   new.sku:=generated;
  end if;
  if nullif(btrim(new.category),'') is not null then
   select * into c from public.product_categories where lower(regexp_replace(btrim(name),'\s+',' ','g'))=lower(regexp_replace(btrim(new.category),'\s+',' ','g'));
   if c.id is null then raise exception 'Pilih kategori terdaftar' using errcode='23514'; end if;
   if not c.is_active and (tg_op='INSERT' or old.category_id is distinct from c.id) then
    raise exception 'Kategori tidak aktif' using errcode='23514';
   end if;
   new.category_id:=c.id; new.category:=c.name;
  elsif tg_op='INSERT' then
   raise exception 'Kategori wajib dipilih' using errcode='23514';
  else new.category_id:=null;
  end if;
 else
  if tg_op='INSERT' and nullif(btrim(new.batch_code),'') is null then
   loop
    num:=nextval('public.phase9_batch_seq'); generated:='BCH-'||to_char(now() at time zone 'Asia/Jakarta','YYYYMMDD')||'-'||repeat('0',greatest(0,6-length(num::text)))||num::text;
    exit when not exists(select 1 from public.batch_code_reservations where code=generated);
   end loop;
   new.batch_code:=generated;
  end if;
  if tg_op='INSERT' or new.batch_code is distinct from old.batch_code then insert into public.batch_code_reservations(code) values(new.batch_code); end if;
 end if;
 return new;
end $$;
create trigger phase9_product_identifiers before insert or update on public.products for each row execute function public.phase9_identifiers();
create trigger phase9_batch_identifiers before insert or update on public.product_batches for each row execute function public.phase9_identifiers();
create function public.phase9_category_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_op='UPDATE' then
  new.updated_at:=now();
  if new.name is distinct from old.name then update public.products set category=new.name where category_id=new.id; end if;
 end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),'CATEGORY_'||tg_op,new.id::text,'Perubahan kategori produk');
 return new;
end $$;
create trigger phase9_category_changed after insert or update on public.product_categories for each row execute function public.phase9_category_changed();
create function public.phase9_category_stamp() returns trigger language plpgsql set search_path='' as $$
begin new.updated_at:=now(); return new; end $$;
create trigger phase9_category_stamp before update on public.product_categories for each row execute function public.phase9_category_stamp();
revoke all on function public.phase9_category_stamp(),public.phase9_category_code() from public,anon,authenticated;
grant execute on function public.phase9_category_code() to authenticated;
create function public.category_product_count(c public.product_categories) returns bigint language sql stable security invoker set search_path='' as $$
 select count(*) from public.products where category_id=c.id
$$;
revoke all on function public.phase9_identifiers(),public.phase9_category_changed(),public.category_product_count(public.product_categories) from public,anon,authenticated;
grant execute on function public.category_product_count(public.product_categories) to authenticated;
revoke all on sequence public.phase9_sku_seq,public.phase9_batch_seq from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
