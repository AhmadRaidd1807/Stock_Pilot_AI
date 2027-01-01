-- Nonaktifkan akun staf. Jalankan sekali di SQL Editor.
begin;

-- Akun yang diblokir langsung kehilangan perannya, walau token lamanya belum habis.
create or replace function public.auth_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from public.profiles p
  where p.id = auth.uid()
    and not exists (select 1 from auth.users u where u.id = p.id and u.banned_until > pg_catalog.now())
$$;

create function public.inactive_staff_ids() returns setof uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.is_manager() is not true then raise insufficient_privilege; end if;
  return query select p.id from public.profiles p join auth.users u on u.id = p.id
    where p.role = 'staf' and u.banned_until > pg_catalog.now();
end $$;

create function public.record_staff_status(p_actor uuid, p_staff uuid, p_active boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs(actor_id, actor_label, action, entity, description)
  select p_actor, (select full_name from public.profiles where id = p_actor),
         case when p_active then 'STAFF_ACCOUNT_ENABLED' else 'STAFF_ACCOUNT_DISABLED' end,
         p_staff::text, 'Status akun staf diubah';
  return true;
end $$;

revoke all on function public.inactive_staff_ids() from public, anon, authenticated;
revoke all on function public.record_staff_status(uuid,uuid,boolean) from public, anon, authenticated;
grant execute on function public.inactive_staff_ids() to authenticated;
grant execute on function public.record_staff_status(uuid,uuid,boolean) to service_role;
notify pgrst, 'reload schema';
commit;