-- Review phase_2_readonly.sql first. Run once as migration owner after approval.
begin;
lock table public.products, public.product_batches, public.sales, public.stock_movements,
 public.suppliers in share row exclusive mode;
do $$ begin
 if exists(select 1 from public.products p join public.product_batches b on b.product_id=p.id
   group by p.id having sum(b.qty)<>p.stock) then
   raise exception 'Saldo batch berbeda. Tinjau rekonsiliasi sebelum migration.';
 end if;
 if exists(select 1 from public.stock_movements m join public.product_batches b on b.id=m.batch_id where m.product_id<>b.product_id)
 then raise exception 'Referensi batch berbeda produk'; end if;
end $$;
alter table public.products add constraint product_limits check(min_stock>=0 and buy_price>=0 and trim(sku)<>'' and trim(name)<>'' and trim(unit)<>'');
alter table public.suppliers add constraint supplier_limits check(moq>=1 and lead_time_days>=0 and trim(name)<>'');
alter table public.product_batches add constraint batch_code_present check(trim(batch_code)<>'');
alter table public.stock_movements add constraint direction_qty check(type='adjustment' or qty>0);
alter table public.sales add constraint sale_price check(unit_price>=0);
alter table public.sales add column batch_id uuid references public.product_batches(id);

-- Expose only master fields for writes; transaction functions own all balance changes.
revoke insert, update, delete, truncate on public.products,public.suppliers,public.product_batches,
 public.sales,public.stock_movements from public,anon,authenticated;
grant insert(sku,name,category,unit,supplier_id,buy_price,min_stock,qr_code),
 update(sku,name,category,unit,supplier_id,buy_price,min_stock,qr_code) on public.products to authenticated;
grant insert(name,contact,lead_time_days,moq),update(name,contact,lead_time_days,moq) on public.suppliers to authenticated;
grant insert(product_id,batch_code,expiry_date),update(batch_code,expiry_date) on public.product_batches to authenticated;

create view public.inventory_products with(security_invoker=true) as
 select p.*,case when stock=0 then 'habis' when stock<=min_stock then 'rendah' else 'aman' end as stock_status from public.products p;
create view public.inventory_suppliers with(security_invoker=true) as select * from public.suppliers;
create view public.inventory_batches with(security_invoker=true) as select * from public.product_batches;
revoke all on public.inventory_products,public.inventory_suppliers,public.inventory_batches from public,anon,authenticated;
grant select,insert,update on public.inventory_products,public.inventory_suppliers,public.inventory_batches to authenticated;

create function public.guard_new_batch() returns trigger language plpgsql security definer set search_path='' as $$
declare balance integer;
begin
 select stock into strict balance from public.products where id=new.product_id for update;
 if balance<>0 and not exists(select from public.product_batches where product_id=new.product_id) then
   raise exception 'Batch pertama memerlukan saldo produk nol' using errcode='23514';
 end if;
 return new;
end $$;
create trigger phase2_first_batch before insert on public.product_batches for each row execute function public.guard_new_batch();

create function public.audit_master_change() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if tg_table_name='products' and tg_op='UPDATE' then
   if (to_jsonb(old)-'stock')=(to_jsonb(new)-'stock') then return new; end if;
 elsif tg_table_name='product_batches' and tg_op='UPDATE' then
   if (to_jsonb(old)-'qty')=(to_jsonb(new)-'qty') then return new; end if;
 end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(auth.uid(),(select full_name from public.profiles where id=auth.uid()),
 tg_argv[0]||case when tg_op='INSERT' then '_CREATED' else '_UPDATED' end,new.id::text,'Perubahan master data');
 return new;
end $$;
create trigger product_audit after insert or update on public.products for each row execute function public.audit_master_change('PRODUCT');
create trigger supplier_audit after insert or update on public.suppliers for each row execute function public.audit_master_change('SUPPLIER');
create trigger batch_audit after insert or update on public.product_batches for each row execute function public.audit_master_change('BATCH');

create or replace function public.apply_stock_movement() returns trigger language plpgsql security definer set search_path='' as $$
declare delta integer;
begin
 perform 1 from public.products where id=new.product_id for update;
 delta:=case when new.type='out' then -new.qty else new.qty end;
 if new.batch_id is null and exists(select from public.product_batches where product_id=new.product_id) then
   raise exception 'Pilih batch untuk produk ini' using errcode='23514';
 end if;
 if new.batch_id is not null then
   update public.product_batches set qty=qty+delta where id=new.batch_id and product_id=new.product_id and qty+delta>=0;
   if not found then raise exception 'Batch tidak sesuai atau saldo batch kurang' using errcode='23514'; end if;
 end if;
 update public.products set stock=stock+delta where id=new.product_id and stock+delta>=0;
 if not found then raise exception 'Saldo produk tidak cukup' using errcode='23514'; end if;
 insert into public.audit_logs(actor_id,actor_label,action,entity,description)
 values(new.created_by,(select full_name from public.profiles where id=new.created_by),
 case new.type when 'in' then 'STOCK_IN_RECORDED' when 'out' then 'STOCK_OUT_RECORDED' else 'STOCK_ADJUSTED' end,
 new.id::text,'Delta '||delta||' produk '||new.product_id);
 return new;
end $$;
create or replace function public.sale_to_movement() returns trigger language plpgsql security definer set search_path='' as $$
begin
 insert into public.stock_movements(product_id,batch_id,type,qty,reason,created_by)
 values(new.product_id,new.batch_id,'out',new.qty,'Penjualan '||new.id,new.created_by);
 insert into public.audit_logs(actor_id,actor_label,action,entity,description) values
 (new.created_by,(select full_name from public.profiles where id=new.created_by),'SALE_RECORDED',new.id::text,'Penjualan '||new.qty||' unit');
 return new;
end $$;

-- A client-generated transaction UUID is the existing table PK. Serialize retries
-- of that UUID and reject a changed actor or payload, even across operation types.
create function public.inventory_transaction(p_id uuid,p_kind text,p_product uuid,p_qty int,
 p_batch uuid default null,p_reason text default null,p_price numeric default null,p_date date default null)
 returns uuid language plpgsql security definer set search_path='' as $$
declare actor uuid:=auth.uid(); m public.stock_movements; s public.sales;
begin
 if actor is null or public.auth_role() is null then raise insufficient_privilege; end if;
 if p_kind='adjustment' and not public.is_manager() then raise insufficient_privilege; end if;
 if p_kind is null or p_kind not in ('sale','in','out','adjustment') or p_qty is null or p_qty=0 or
 (p_kind<>'adjustment' and p_qty<0) or (p_kind='adjustment' and nullif(trim(p_reason),'') is null) or
 (p_kind='sale' and (p_price is null or p_price<0 or p_price<>round(p_price,2) or p_date is null))
 then raise exception 'Transaksi tidak valid' using errcode='23514'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
 select * into m from public.stock_movements where id=p_id;
 if found then
   if (m.created_by,m.type::text,m.product_id,m.qty,m.batch_id,m.reason) is not distinct from
      (actor,p_kind,p_product,p_qty,p_batch,p_reason) then return p_id; end if;
   raise unique_violation;
 end if;
 select * into s from public.sales where id=p_id;
 if found then
   if p_kind='sale' and (s.created_by,s.product_id,s.qty,s.batch_id,s.unit_price,s.sold_on) is not distinct from
      (actor,p_product,p_qty,p_batch,p_price,p_date) then return p_id; end if;
   raise unique_violation;
 end if;
 perform 1 from public.products where id=p_product for update;
 if not found then raise foreign_key_violation; end if;
 if p_kind='sale' then
   insert into public.sales(id,product_id,batch_id,qty,unit_price,sold_on,created_by)
   values(p_id,p_product,p_batch,p_qty,p_price,p_date,actor);
 else
   insert into public.stock_movements(id,product_id,batch_id,type,qty,reason,created_by)
   values(p_id,p_product,p_batch,p_kind::public.movement_type,p_qty,p_reason,actor);
 end if;
 return p_id;
end $$;
revoke all on function public.inventory_transaction(uuid,text,uuid,int,uuid,text,numeric,date) from public,anon;
grant execute on function public.inventory_transaction(uuid,text,uuid,int,uuid,text,numeric,date) to authenticated;
create index inventory_batch_product on public.product_batches(product_id,expiry_date);
create index inventory_sale_date on public.sales(sold_on,id);
create index inventory_movement_time on public.stock_movements(created_at,id);
commit;
