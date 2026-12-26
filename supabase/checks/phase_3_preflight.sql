-- SQL Editor; catalog/data reads only. Inspect every result set before 008.
begin transaction read only;
select current_setting('server_version') as postgres_version;

with deps(migration,signature) as (values
 ('001','auth_role()'),('001','is_manager()'),('001','guard_po_decision()'),('001','log_po_created()'),
 ('003','record_staff_creation(uuid,uuid)'),('004','create_po_draft(uuid,uuid,text,jsonb)'),
 ('004','decide_po(uuid,boolean,text,numeric)'),('004','refresh_po(uuid)'),('004','log_po_review()'),
 ('005','inventory_transaction(uuid,text,uuid,integer,uuid,text,numeric,date)'),
 ('005','apply_stock_movement()'),('005','sale_to_movement()'),('006','inventory_summary(integer,integer)'))
select migration,signature,p.oid is not null as present,p.prosecdef as definer,
       has_function_privilege('authenticated',p.oid,'execute') as authenticated_execute,
       pg_get_functiondef(p.oid) as definition
from deps left join pg_proc p on p.oid=to_regprocedure('public.'||signature) order by migration,signature;

with deps(name) as (values ('po_seq'),('profiles'),('products'),('suppliers'),('product_batches'),('audit_logs'),
 ('purchase_orders'),('purchase_order_items'),('stock_movements'),('sales'),('agent_runs'),('schedules'),
 ('inventory_products'),('inventory_suppliers'),('inventory_batches'),('audit_staff_created_once'),('po_once_per_run'))
select name,c.oid is not null as present,c.relkind,c.relrowsecurity,c.reloptions
from deps left join pg_class c on c.oid=to_regclass('public.'||name) order by name;

select not has_any_column_privilege('authenticated','public.profiles','UPDATE') as profiles_readonly_002;
select table_name,column_name,data_type from information_schema.columns
where table_schema='public' and table_name in ('purchase_orders','purchase_order_items','product_batches','schedules')
order by table_name,ordinal_position;
select tgrelid::regclass,tgname,tgenabled,pg_get_triggerdef(oid) from pg_trigger
where not tgisinternal and tgrelid in ('auth.users'::regclass,'public.purchase_orders'::regclass,
 'public.stock_movements'::regclass,'public.sales'::regclass,'public.agent_runs'::regclass);
select tablename,policyname,roles,cmd,qual,with_check from pg_policies where schemaname='public'
and tablename in ('purchase_orders','purchase_order_items','products','stock_movements','audit_logs','schedules');
select grantee,table_name,column_name,privilege_type from information_schema.column_privileges
where table_schema='public' and table_name in ('purchase_orders','purchase_order_items')
and grantee in ('authenticated','anon','PUBLIC') order by table_name,grantee,column_name;
select status,count(*) as existing_orders from public.purchase_orders group by status;
select count(*) as empty_drafts from public.purchase_orders o where status='draft'
and not exists(select 1 from public.purchase_order_items i where i.po_id=o.id);
select count(*) as missing_snapshots from public.purchase_order_items where stock_snapshot is null;
select to_regclass('public.po_receipts') as existing_receipts,to_regclass('public.po_outstanding') as existing_view,
 exists(select 1 from information_schema.columns where table_schema='public' and table_name='purchase_orders' and column_name='fulfillment') as existing_fulfillment;
select proname,pg_get_function_identity_arguments(oid) from pg_proc where pronamespace='public'::regnamespace
and proname in ('po_lines','po_history','save_manual_po','mark_po_ordered','receive_po_item','decide_po_reviewed');

-- Read-only: inspect actual privileges and owners, including inherited EXECUTE.
select p.oid::regprocedure as signature, pg_get_userbyid(p.proowner) as function_owner,
       p.prosecdef as security_definer, p.proconfig as settings,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute, p.proacl
from pg_proc p where p.oid in (
  to_regprocedure('public.decide_po(uuid,boolean,text,numeric)'),
  to_regprocedure('public.decide_po_reviewed(uuid,boolean,text,numeric,integer)'));
select to_regclass('supabase_migrations.schema_migrations') as migration_history_table,
       to_regprocedure('public.decide_po_reviewed(uuid,boolean,text,numeric,integer)') as reviewed_decision;
-- History table presence alone does not establish which files were applied.

-- SECURITY DEFINER lama dengan search_path public memerlukan schema yang tidak writable oleh klien.
select has_schema_privilege('anon','public','CREATE') as anon_can_create_in_public,
       has_schema_privilege('authenticated','public','CREATE') as authenticated_can_create_in_public;

commit;
