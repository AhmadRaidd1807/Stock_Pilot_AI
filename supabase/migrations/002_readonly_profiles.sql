begin;
-- Owner/administrator can inspect profiles. Provisioning runs through the Auth trigger.
drop policy if exists profiles_update on public.profiles;
revoke insert, update, delete, truncate on public.profiles from public, anon, authenticated;
commit;
