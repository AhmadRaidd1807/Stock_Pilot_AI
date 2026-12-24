-- Review before deployment. Run as the trusted migration owner.
begin;
create unique index audit_staff_created_once
  on public.audit_logs (entity) where action = 'STAFF_ACCOUNT_CREATED';

create function public.record_staff_creation(p_actor uuid, p_staff uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare
  actor_name text;
  creation_time timestamptz;
begin
  select full_name into actor_name from public.profiles
    where id = p_actor and role = 'admin' for share;
  if not found then raise exception 'Admin profile required'; end if;

  -- Only the Auth Admin API can set raw_app_meta_data. Never trust user_metadata here.
  select u.created_at into creation_time
    from auth.users u join public.profiles p on p.id = u.id
    where u.id = p_staff and p.role = 'staf'
      and u.raw_app_meta_data ->> 'stockpilot_staff_creator' = p_actor::text
    for share of p;
  if not found then raise exception 'Staff provisioning origin or profile unavailable'; end if;

  insert into public.audit_logs(actor_id, actor_label, action, entity, description, result, created_at)
    values (p_actor, coalesce(nullif(actor_name,''), 'Admin'), 'STAFF_ACCOUNT_CREATED',
            p_staff::text, 'Admin membuat akun Staf.', 'success', creation_time)
    on conflict (entity) where action = 'STAFF_ACCOUNT_CREATED' do nothing;
  return exists (select 1 from public.audit_logs where entity = p_staff::text
    and action = 'STAFF_ACCOUNT_CREATED' and actor_id = p_actor and result = 'success');
end;
$$;
revoke all on function public.record_staff_creation(uuid,uuid) from public, anon, authenticated;
grant execute on function public.record_staff_creation(uuid,uuid) to service_role;
commit;
