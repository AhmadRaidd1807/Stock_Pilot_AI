-- Apply immediately after 008 in an isolated test environment first.
-- Disable access to PO decisions until BOTH migrations and verification finish.
begin;

-- Keep the legacy implementation as an internal helper. Its SECURITY DEFINER
-- owner can call it from the revision-checking SECURITY DEFINER wrapper.
revoke execute on function public.decide_po(uuid,boolean,text,numeric) from public, anon, authenticated;

create or replace function public.decide_po_reviewed(
  p_po uuid, p_approve boolean, p_note text, p_expected_total numeric, p_revision integer
) returns text language plpgsql security definer set search_path = '' as $$
declare current_revision integer;
begin
  if public.auth_role() is distinct from 'owner' then raise insufficient_privilege; end if;
  if p_revision is null or p_revision < 0 then
    raise sqlstate 'PT409' using message='Revisi draft wajib diberikan. Buka kembali PO.';
  end if;
  select revision into current_revision from public.purchase_orders where id=p_po for update;
  if not found or current_revision is distinct from p_revision then
    raise sqlstate 'PT409' using message='Versi draft berubah. Buka kembali PO.';
  end if;
  return public.decide_po(p_po,p_approve,p_note,p_expected_total);
end $$;

revoke all on function public.decide_po_reviewed(uuid,boolean,text,numeric,integer) from public, anon, authenticated;
grant execute on function public.decide_po_reviewed(uuid,boolean,text,numeric,integer) to authenticated;

-- Fail closed if inherited role grants leave the legacy RPC accessible.
do $$ begin
  if has_function_privilege('authenticated','public.decide_po(uuid,boolean,text,numeric)','EXECUTE')
     or has_function_privilege('anon','public.decide_po(uuid,boolean,text,numeric)','EXECUTE') then
    raise exception 'Legacy decide_po masih dapat diakses melalui inherited grants';
  end if;
  if has_function_privilege('anon','public.decide_po_reviewed(uuid,boolean,text,numeric,integer)','EXECUTE')
     or not has_function_privilege('authenticated','public.decide_po_reviewed(uuid,boolean,text,numeric,integer)','EXECUTE') then
    raise exception 'Periksa inherited grants pada wrapper keputusan';
  end if;
  if not has_function_privilege(
       (select proowner from pg_proc where oid='public.decide_po_reviewed(uuid,boolean,text,numeric,integer)'::regprocedure),
       'public.decide_po(uuid,boolean,text,numeric)', 'EXECUTE') then
    raise exception 'Pemilik wrapper tidak dapat memanggil helper keputusan';
  end if;
end $$;
notify pgrst, 'reload schema';
commit;
