-- Read-only postflight. Catalog and ACL checks only.
select p.oid::regprocedure as function, p.prosecdef,p.proconfig,
   pg_catalog.has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
   pg_catalog.has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
   exists(select 1 from pg_catalog.aclexplode(coalesce(p.proacl,pg_catalog.acldefault('f',p.proowner))) a
          where a.grantee=0 and a.privilege_type='EXECUTE') as public_execute
from pg_catalog.pg_proc p
where p.oid=to_regprocedure('public.confirm_agent_draft(uuid,uuid,uuid,numeric,jsonb)');
