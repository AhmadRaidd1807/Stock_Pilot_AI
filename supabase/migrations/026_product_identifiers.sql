-- Identifier registry: exact strings, leading zeros retained, one product per code.
begin;
do $$ begin
 if exists(select code from (select id,sku code from public.products union all select id,qr_code from public.products where qr_code is not null) x group by code having count(distinct id)>1) then
  raise exception 'Identifier collision exists: review SKU/QR before applying 026';
 end if;
end $$;
create table public.product_identifiers(
 code text primary key check(length(code) between 1 and 240 and code=btrim(code)),
 product_id uuid not null references public.products(id) on delete cascade,
 kinds text[] not null,
 created_at timestamptz not null default now()
);
alter table public.product_identifiers enable row level security;
revoke all on public.product_identifiers from public,anon,authenticated;
grant select on public.product_identifiers to authenticated;
create policy product_identifier_read on public.product_identifiers for select to authenticated using(public.auth_role() is not null);
insert into public.product_identifiers(code,product_id,kinds)
 select code,min(id::text)::uuid,array_agg(distinct kind) from (
 select id,sku code,'sku'::text kind from public.products union all select id,qr_code,'qr' from public.products where qr_code is not null) x group by code;
create function public.phase9_identifier_sync() returns trigger language plpgsql security definer set search_path='' as $$
declare c text; k text; target uuid;
begin
 -- Drop only old SKU/QR roles. Preserve separately registered manufacturer aliases.
 update public.product_identifiers set kinds=array_remove(array_remove(kinds,'sku'),'qr') where product_id=new.id;
 delete from public.product_identifiers where product_id=new.id and cardinality(kinds)=0;
 for c,k in select new.sku,'sku' union all select new.qr_code,'qr' where new.qr_code is not null loop
  insert into public.product_identifiers(code,product_id,kinds) values(c,new.id,array[k])
   on conflict(code) do update set kinds=case when product_identifiers.product_id=new.id then
    (select array_agg(distinct item) from unnest(product_identifiers.kinds||excluded.kinds) item) else product_identifiers.kinds end
   returning product_id into target;
  if target<>new.id then raise unique_violation; end if;
 end loop;
 return new;
end $$;
create trigger phase9_identifier_sync after insert or update of sku,qr_code on public.products for each row execute function public.phase9_identifier_sync();
create function public.save_product_barcode(p_product uuid,p_code text,p_remove boolean default false) returns text
language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
 if auth.uid() is null or public.is_manager() is not true then raise insufficient_privilege; end if;
 if p_code is null or length(p_code) not between 1 and 240 or p_code<>btrim(p_code) or p_code~'[[:cntrl:]]' or p_code like 'STOCKPILOT:%' then raise check_violation; end if;
 perform 1 from public.products where id=p_product for update;
 if not found then raise foreign_key_violation; end if;
 if p_remove then
  update public.product_identifiers set kinds=array_remove(kinds,'barcode') where product_id=p_product and code=p_code;
  delete from public.product_identifiers where product_id=p_product and code=p_code and cardinality(kinds)=0;
 else
  insert into public.product_identifiers(code,product_id,kinds) values(p_code,p_product,array['barcode'])
  on conflict(code) do update set kinds=case when product_identifiers.product_id=p_product then
   (select array_agg(distinct item) from unnest(product_identifiers.kinds||excluded.kinds) item) else product_identifiers.kinds end
  returning product_id into target;
  if target<>p_product then raise unique_violation; end if;
 end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),'PRODUCT_BARCODE_CHANGED',p_product::text,'Mapping barcode diperbarui');
 return p_code;
end $$;
revoke all on function public.phase9_identifier_sync(),public.save_product_barcode(uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.save_product_barcode(uuid,text,boolean) to authenticated;
notify pgrst,'reload schema';
commit;
