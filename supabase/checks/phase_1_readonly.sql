begin transaction read only;
select table_name,column_name,data_type,udt_name,column_default from information_schema.columns
where table_schema='public' order by table_name,ordinal_position;
select conrelid::regclass as relation,conname,pg_get_constraintdef(oid) as definition
from pg_constraint where connamespace='public'::regnamespace and contype='f';
select relname,relrowsecurity from pg_class where relnamespace='public'::regnamespace and relkind='r';
select * from pg_policies where schemaname='public';
select grantee,privilege_type from information_schema.table_privileges
where table_schema='public' and table_name='profiles';
select grantee,column_name,privilege_type from information_schema.column_privileges
where table_schema='public' and table_name='profiles';
select tgrelid::regclass as relation,tgname,tgenabled,pg_get_triggerdef(t.oid),pg_get_functiondef(tgfoid)
from pg_trigger t join pg_class c on c.oid=t.tgrelid
where not tgisinternal and (c.relnamespace='public'::regnamespace or tgrelid='auth.users'::regclass);
select pg_get_functiondef(oid) from pg_proc where pronamespace='public'::regnamespace
and proname in ('auth_role','is_manager','handle_new_user','guard_po_decision','log_po_created','sale_to_movement','apply_stock_movement');
select count(*) as users_without_profile from auth.users u left join public.profiles p on p.id=u.id where p.id is null;
rollback;
