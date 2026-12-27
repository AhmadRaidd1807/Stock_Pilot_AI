-- Read-only preflight for draft 015.
select to_regclass('public.agent_runs') as agent_runs, to_regclass('public.po_outstanding') as outstanding,
       to_regclass('public.po_once_per_run') as uniqueness,
       to_regprocedure('public.create_po_draft(uuid,uuid,text,jsonb)') as legacy_function,
       to_regprocedure('public.confirm_agent_draft(uuid,uuid,uuid,numeric,jsonb)') as already_installed;
select c.relname,c.relrowsecurity from pg_catalog.pg_class c
where c.oid in ('public.agent_runs'::regclass,'public.purchase_orders'::regclass,'public.purchase_order_items'::regclass);
select event_object_table, trigger_name, action_timing, event_manipulation from information_schema.triggers
where event_object_schema='public' and event_object_table in ('agent_runs','purchase_orders');
