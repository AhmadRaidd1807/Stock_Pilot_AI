-- Read-only. Run in SQL Editor before and after the reviewed migration.
select relrowsecurity from pg_class where oid='public.audit_logs'::regclass;
select * from pg_policies where schemaname='public' and tablename='audit_logs';
select r, has_table_privilege(r,'public.audit_logs','SELECT') as can_read,
  has_table_privilege(r,'public.audit_logs','INSERT') as direct_insert,
  has_function_privilege(r,to_regprocedure('public.record_staff_creation(uuid,uuid)'),'EXECUTE') as can_record
from unnest(array['anon','authenticated','service_role']) r;
select entity,count(*) from public.audit_logs where action='STAFF_ACCOUNT_CREATED'
group by entity having count(*)>1;
select pg_get_functiondef(to_regprocedure('public.record_staff_creation(uuid,uuid)'));
-- The function owner performs the insert. The service role only needs EXECUTE.
select pg_get_userbyid(p.proowner) as function_owner, p.prosecdef as security_definer,
  has_schema_privilege(p.proowner,'auth','USAGE') as auth_schema_usage,
  has_table_privilege(p.proowner,'auth.users','SELECT') as auth_read,
  has_table_privilege(p.proowner,'public.profiles','SELECT') as profile_read,
  has_table_privilege(p.proowner,'public.audit_logs','INSERT') as audit_insert
from pg_proc p where p.oid=to_regprocedure('public.record_staff_creation(uuid,uuid)');
