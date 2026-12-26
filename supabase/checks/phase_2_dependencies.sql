-- One read-only result set. Missing catalog objects appear as false.
-- "allowed" is authenticated's effective SELECT / EXECUTE, not a user RLS test.
with relations(migration,object_name) as (values
 ('001','products'),('001','product_batches'),('001','stock_movements'),('001','sales'),('001','suppliers'),
 ('004','agent_runs'),('004','po_once_per_run'),('005','inventory_products'),('005','inventory_batches'),('005','inventory_suppliers')
), routines(migration,object_name) as (values
 ('004','create_po_draft(uuid,uuid,text,jsonb)'),('004','decide_po(uuid,boolean,text,numeric)'),('004','refresh_po(uuid)'),
 ('005','inventory_transaction(uuid,text,uuid,integer,uuid,text,numeric,date)'),('006','inventory_summary(integer,integer)')
), cols(migration,tab,col) as (values
 ('004','purchase_orders','run_id'),('004','purchase_orders','needs_review'),('004','purchase_orders','review_note'),
 ('004','purchase_orders','decision_note'),('004','purchase_order_items','stock_snapshot'),('005','sales','batch_id')
)
select migration,object_name,c.oid is not null as present,
 case when c.relkind in ('r','v') then has_table_privilege('authenticated',c.oid,'select') end as allowed,
 case when c.relkind='r' then 'RLS='||c.relrowsecurity::text when c.relkind='v' then array_to_string(c.reloptions,',') end as detail
from relations left join pg_class c on c.oid=to_regclass('public.'||object_name)
union all
select migration,object_name,p.oid is not null,has_function_privilege('authenticated',p.oid,'execute'),array_to_string(p.proargnames,',')
from routines left join pg_proc p on p.oid=to_regprocedure('public.'||object_name)
union all
select migration,tab||'.'||col,exists(select from information_schema.columns where table_schema='public' and table_name=tab and column_name=col),null,null from cols
union all
select '001',t.tgname,true,null,t.tgenabled::text||' '||pg_get_triggerdef(t.oid)
from pg_trigger t where not t.tgisinternal and t.tgrelid in (to_regclass('public.sales'),to_regclass('public.stock_movements'))
union all
select 'RLS',tablename||'.'||policyname,true,null,cmd||' '||coalesce(qual,'')||' '||coalesce(with_check,'')
from pg_policies where schemaname='public' and tablename in ('products','suppliers','product_batches','sales','stock_movements')
order by 1,2;
