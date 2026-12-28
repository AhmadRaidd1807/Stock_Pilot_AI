-- User-owned conversation titles and archive state, separate from AI instructions.
begin;

create table public.agent_run_metadata (
  run_id uuid primary key references public.agent_runs(id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles,
  title text check (title is null or length(btrim(title)) between 1 and 80),
  archived_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint agent_run_metadata_archive_shape check (title is not null or archived_at is not null)
);

alter table public.agent_run_metadata enable row level security;
revoke all on public.agent_run_metadata from anon;
grant select, insert, update on public.agent_run_metadata to authenticated;
create policy agent_run_metadata_read on public.agent_run_metadata for select to authenticated
  using (public.is_manager() and user_id = auth.uid());
create policy agent_run_metadata_insert on public.agent_run_metadata for insert to authenticated
  with check (public.is_manager() and user_id = auth.uid());
create policy agent_run_metadata_update on public.agent_run_metadata for update to authenticated
  using (public.is_manager() and user_id = auth.uid())
  with check (public.is_manager() and user_id = auth.uid());

commit;
