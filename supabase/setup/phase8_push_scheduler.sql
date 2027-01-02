-- Optional setup AFTER 022, in Supabase SQL Editor. No secrets in this file.
-- First create two Vault secrets through the dashboard:
-- stockpilot_push_url = https://YOUR-DEPLOYMENT/api/v1/internal/push/dispatch
-- stockpilot_push_dispatch_secret = same secret as backend PUSH_DISPATCH_SECRET (>=32 chars)
create extension if not exists pg_cron;
create extension if not exists pg_net;
do $$ begin
 if to_regclass('vault.decrypted_secrets') is null then
  raise exception 'Aktifkan Supabase Vault dan buat kedua secret dahulu';
 end if;
end $$;
-- pg_net stores request headers internally. Do not expose these tables to client roles.
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated;
revoke all on vault.decrypted_secrets from public,anon,authenticated;
create or replace function public.push_dispatch_tick() returns void
language plpgsql security definer set search_path='' as $$
declare target text; secret text;
begin
 select decrypted_secret into target from vault.decrypted_secrets where name='stockpilot_push_url';
 select decrypted_secret into secret from vault.decrypted_secrets where name='stockpilot_push_dispatch_secret';
 if target is null or target !~ '^https://[A-Za-z0-9.-]+/api/v1/internal/push/dispatch$'
  or secret is null or length(secret)<32 then
  raise exception 'Konfigurasi Vault dispatcher belum lengkap';
 end if;
 perform net.http_post(url:=target,headers:=jsonb_build_object('Content-Type','application/json',
  'Authorization','Bearer '||secret),body:='{}'::jsonb,timeout_milliseconds:=45000);
end $$;
revoke all on function public.push_dispatch_tick() from public,anon,authenticated,service_role;
select cron.schedule('stockpilot-web-push','* * * * *','select public.push_dispatch_tick()');
-- Stop only this job: select cron.unschedule('stockpilot-web-push');
-- Observe status, not request headers: select status_code,created from net._http_response order by created desc limit 10;
