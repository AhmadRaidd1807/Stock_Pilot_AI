-- Phase 8. Requires 018 and 021. No historical notification backfill, no HTTP in triggers.
begin;
create table public.push_subscriptions (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 endpoint text not null unique check(length(endpoint) between 20 and 2048),
 p256dh text not null check(length(p256dh) between 80 and 100),
 auth text not null check(length(auth) between 20 and 30),
 device_name text not null default 'Perangkat' check(length(device_name)<=100),
 browser text not null default '' check(length(browser)<=80),
 platform text not null default '' check(length(platform)<=80),
 is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 last_seen_at timestamptz not null default now()
);
create table public.notification_preferences (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 push_enabled boolean not null default false,
 stock_alerts boolean not null default true, expiry_alerts boolean not null default true,
 anomaly_alerts boolean not null default true, purchase_order_alerts boolean not null default true,
 report_alerts boolean not null default true, failure_alerts boolean not null default true,
 updated_at timestamptz not null default now()
);
create table public.push_deliveries (
 id uuid primary key default gen_random_uuid(),
 notification_id uuid references public.notifications(id) on delete cascade,
 subscription_id uuid not null references public.push_subscriptions(id) on delete cascade,
 -- Snapshot prevents a queued message crossing an endpoint ownership change.
 user_id uuid not null references public.profiles(id) on delete cascade,
 status text not null default 'pending' check(status in ('pending','processing','sent','retry','failed','skipped')),
 attempts integer not null default 0 check(attempts>=0),
 next_attempt_at timestamptz not null default now(), processing_started_at timestamptz,
 lease_token uuid, sent_at timestamptz, last_error text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(notification_id,subscription_id)
);
create index push_due on public.push_deliveries(next_attempt_at) where status in ('pending','retry');
create index push_lease on public.push_deliveries(processing_started_at) where status='processing';
create index push_user on public.push_subscriptions(user_id) where is_active;
create table public.push_rate_limits (
 user_id uuid references public.profiles(id) on delete cascade,
 action text not null, window_start timestamptz not null default now(), hits int not null default 0,
 primary key(user_id,action)
);
create table public.push_enqueue_failures (
 notification_id uuid primary key references public.notifications(id) on delete cascade,
 created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.push_deliveries enable row level security;
alter table public.push_rate_limits enable row level security;
alter table public.push_enqueue_failures enable row level security;
-- No direct client table access, including endpoint/keys. All user operations use push_manage.
revoke all on public.push_subscriptions,public.notification_preferences,public.push_deliveries,
 public.push_rate_limits,public.push_enqueue_failures from public,anon,authenticated;

create function public.push_allowed(p_user uuid,p_kind text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select push_enabled and case p_kind
 when 'stok' then stock_alerts when 'kedaluwarsa' then expiry_alerts
 when 'anomali' then anomaly_alerts when 'draft_po' then purchase_order_alerts
 when 'briefing' then report_alerts when 'mingguan' then report_alerts when 'laporan' then report_alerts
 when 'kegagalan' then failure_alerts else false end
 from public.notification_preferences where user_id=p_user),false)
$$;
create function public.push_eligible(p_delivery uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.push_deliveries d
 join public.push_subscriptions s on s.id=d.subscription_id and s.user_id=d.user_id and s.is_active
 join public.profiles p on p.id=s.user_id join auth.users u on u.id=p.id
 join public.notification_preferences pref on pref.user_id=p.id and pref.push_enabled
 left join public.notifications n on n.id=d.notification_id
 where d.id=p_delivery and (u.banned_until is null or u.banned_until<=now())
 and (d.notification_id is null or (n.resolved_at is null and p.role::text=any(n.audience)
 and public.push_allowed(p.id,n.kind))))
$$;
create function public.push_enqueue(p_notification uuid) returns void
language sql security definer set search_path='' as $$
 insert into public.push_deliveries(notification_id,subscription_id,user_id)
 select n.id,s.id,s.user_id from public.notifications n
 join public.profiles p on p.role::text=any(n.audience)
 join auth.users u on u.id=p.id and (u.banned_until is null or u.banned_until<=now())
 join public.push_subscriptions s on s.user_id=p.id and s.is_active and s.created_at<=n.created_at
 where n.id=p_notification and n.resolved_at is null and public.push_allowed(p.id,n.kind)
 on conflict(notification_id,subscription_id) do nothing
$$;
create function public.push_notification_insert() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 begin
  perform public.push_enqueue(new.id);
 exception when others then
  -- Queue failure must not roll back inventory/automation. Retry only these recorded events.
  insert into public.push_enqueue_failures(notification_id) values(new.id) on conflict do nothing;
 end;
 return new;
end $$;
create trigger push_notification_insert after insert on public.notifications
 for each row execute function public.push_notification_insert();

create function public.push_manage(p_action text,p_data jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); sub public.push_subscriptions; pref public.notification_preferences;
 sid uuid; hits int; lim int; answer jsonb; k text;
begin
 if uid is null or public.auth_role() is null then raise insufficient_privilege; end if;
 if p_action in ('subscribe','test') then
  lim:=case when p_action='test' then 3 else 20 end;
  insert into public.push_rate_limits(user_id,action,hits) values(uid,p_action,1)
  on conflict(user_id,action) do update set
   hits=case when push_rate_limits.window_start<now()-interval '1 minute' then 1 else push_rate_limits.hits+1 end,
   window_start=case when push_rate_limits.window_start<now()-interval '1 minute' then now() else push_rate_limits.window_start end
  returning push_rate_limits.hits into hits;
  if hits>lim then raise sqlstate 'PT429' using message='Terlalu banyak permintaan push.'; end if;
 end if;
 insert into public.notification_preferences(user_id) values(uid) on conflict do nothing;
 if p_action='subscribe' then
  -- Also validate direct RPC callers. Only exact public vendor hostnames are allowed.
  if length(p_data->>'endpoint')>2048 or (p_data->>'endpoint') !~
   '^https://(fcm[.]googleapis[.]com|updates[.]push[.]services[.]mozilla[.]com|web[.]push[.]apple[.]com|[a-z0-9-]+[.]notify[.]windows[.]com)/[A-Za-z0-9_/?=&%+.:~-]+$'
   or coalesce(p_data->>'p256dh','') !~ '^[A-Za-z0-9_-]{87}=$|^[A-Za-z0-9_-]{87}$'
   or coalesce(p_data->>'auth','') !~ '^[A-Za-z0-9_-]{22}(==)?$'
  then raise sqlstate '22023' using message='Subscription tidak valid.'; end if;
  -- Serialize concurrent registrations for the same endpoint without exposing its owner.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_data->>'endpoint',0));
  select * into sub from public.push_subscriptions where endpoint=p_data->>'endpoint' for update;
  if found and sub.user_id<>uid and sub.is_active then
   raise sqlstate 'PT409' using message='Lepaskan subscription browser sebelum mengganti akun.';
  end if;
  if sub.id is not null and sub.user_id<>uid then
   -- Rotate the browser binding ID too, so old in-flight provider messages cannot match the new account.
   delete from public.push_subscriptions where id=sub.id;
  end if;
  insert into public.push_subscriptions(user_id,endpoint,p256dh,auth,device_name,browser,platform)
  values(uid,p_data->>'endpoint',p_data->>'p256dh',p_data->>'auth',
   coalesce(p_data->>'device_name','Perangkat'),coalesce(p_data->>'browser',''),coalesce(p_data->>'platform',''))
  on conflict(endpoint) do update set user_id=uid,p256dh=excluded.p256dh,auth=excluded.auth,
   device_name=excluded.device_name,browser=excluded.browser,platform=excluded.platform,is_active=true,
   last_seen_at=now(),updated_at=now() returning id into sid;
  return jsonb_build_object('id',sid);
 elsif p_action='unsubscribe' then
  update public.push_subscriptions set is_active=false,updated_at=now()
   where user_id=uid and endpoint=p_data->>'endpoint';
  return '{}'::jsonb;
 elsif p_action='delete' then
  update public.push_subscriptions set is_active=false,updated_at=now()
   where user_id=uid and id=(p_data->>'id')::uuid returning id into sid;
  if sid is null then raise sqlstate 'PT404' using message='Perangkat tidak ditemukan.'; end if;
  return '{}'::jsonb;
 elsif p_action='devices' then
  select coalesce(jsonb_agg(jsonb_build_object('id',id,'device_name',device_name,'browser',browser,
   'platform',platform,'last_seen_at',last_seen_at) order by last_seen_at desc),'[]'::jsonb) into answer
   from public.push_subscriptions where user_id=uid and is_active;
  return answer;
 elsif p_action in ('preferences','update_preferences') then
  if p_action='update_preferences' then
   for k in select jsonb_object_keys(p_data) loop
    if k not in ('push_enabled','stock_alerts','expiry_alerts','anomaly_alerts',
     'purchase_order_alerts','report_alerts','failure_alerts') or jsonb_typeof(p_data->k)<>'boolean'
    then raise sqlstate '22023' using message='Preferensi tidak valid.'; end if;
   end loop;
   select * into pref from public.notification_preferences where user_id=uid for update;
   pref:=jsonb_populate_record(pref,p_data);
   update public.notification_preferences set push_enabled=pref.push_enabled,stock_alerts=pref.stock_alerts,
    expiry_alerts=pref.expiry_alerts,anomaly_alerts=pref.anomaly_alerts,purchase_order_alerts=pref.purchase_order_alerts,
    report_alerts=pref.report_alerts,failure_alerts=pref.failure_alerts,updated_at=now() where user_id=uid;
  end if;
  select to_jsonb(x)-'user_id' into answer from public.notification_preferences x where user_id=uid;
  return answer;
 elsif p_action='test' then
  select id into sid from public.push_subscriptions where id=(p_data->>'id')::uuid and user_id=uid and is_active;
  if sid is null then raise sqlstate 'PT404' using message='Perangkat tidak ditemukan.'; end if;
  if not exists(select 1 from public.notification_preferences where user_id=uid and push_enabled) then
   raise sqlstate 'PT409' using message='Aktifkan preferensi push terlebih dahulu.'; end if;
  insert into public.push_deliveries(subscription_id,user_id) values(sid,uid);
  return jsonb_build_object('queued',true);
 end if;
 raise sqlstate '22023' using message='Aksi tidak valid.';
end $$;

create function public.push_claim(p_limit int,p_max int) returns jsonb
language plpgsql security definer set search_path='' as $$
declare answer jsonb; f record;
begin
 -- Only failed enqueue attempts are recovered; never scan all old notifications.
 for f in select notification_id from public.push_enqueue_failures order by created_at limit 25 for update skip locked loop
  begin
   perform public.push_enqueue(f.notification_id);
   delete from public.push_enqueue_failures where notification_id=f.notification_id;
  exception when others then null;
  end;
 end loop;
 update public.push_deliveries set status='failed',last_error='attempt_limit',updated_at=now()
 where attempts>=greatest(1,least(p_max,5)) and (status in ('pending','retry') or
  (status='processing' and processing_started_at<now()-interval '2 minutes'));
 with due as (
  select id from public.push_deliveries where attempts<greatest(1,least(p_max,5)) and
   ((status in ('pending','retry') and next_attempt_at<=now()) or
    (status='processing' and processing_started_at<now()-interval '2 minutes'))
  order by next_attempt_at,id limit greatest(1,least(p_limit,25)) for update skip locked
 ), claimed as (
  update public.push_deliveries d set status='processing',attempts=attempts+1,
   processing_started_at=now(),lease_token=gen_random_uuid(),updated_at=now()
  from due where d.id=due.id returning d.id,d.lease_token,d.attempts
 ) select coalesce(jsonb_agg(to_jsonb(claimed)),'[]'::jsonb) into answer from claimed;
 return answer;
end $$;
create function public.push_prepare(p_id uuid,p_token uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare answer jsonb;
begin
 if not public.push_eligible(p_id) then
  update public.push_deliveries set status='skipped',last_error='ineligible',updated_at=now()
   where id=p_id and lease_token=p_token and status='processing';
  return null;
 end if;
 select jsonb_build_object('endpoint',s.endpoint,'keys',jsonb_build_object('p256dh',s.p256dh,'auth',s.auth),
  'device',s.id,'kind',coalesce(n.kind,'test'),'notification_id',coalesce(n.id,d.id)) into answer
 from public.push_deliveries d join public.push_subscriptions s on s.id=d.subscription_id
 left join public.notifications n on n.id=d.notification_id
 where d.id=p_id and d.status='processing' and d.lease_token=p_token
 and d.processing_started_at>now()-interval '2 minutes';
 return answer;
end $$;
create function public.push_finish(p_id uuid,p_token uuid,p_status text,p_error text,p_delay int,p_expired boolean)
returns boolean language plpgsql security definer set search_path='' as $$
declare sid uuid; started timestamptz;
begin
 if p_status not in ('sent','retry','failed','skipped') then raise invalid_parameter_value; end if;
 update public.push_deliveries set status=p_status,last_error=left(p_error,80),
  next_attempt_at=now()+make_interval(secs=>greatest(1,least(p_delay,86400))),
  sent_at=case when p_status='sent' then now() else null end,updated_at=now()
 where id=p_id and lease_token=p_token and status='processing' returning subscription_id,processing_started_at into sid,started;
 if sid is null then return false; end if;
 if p_expired then
  update public.push_subscriptions set is_active=false,updated_at=now() where id=sid and updated_at<=started;
 end if;
 return true;
end $$;
-- Explicitly close default PostgreSQL function EXECUTE privileges.
revoke all on function public.push_allowed(uuid,text), public.push_eligible(uuid),public.push_enqueue(uuid),
 public.push_notification_insert(),public.push_manage(text,jsonb),public.push_claim(int,int),
 public.push_prepare(uuid,uuid),public.push_finish(uuid,uuid,text,text,int,boolean) from public,anon,authenticated;
grant execute on function public.push_manage(text,jsonb) to authenticated;
grant execute on function public.push_claim(int,int),public.push_prepare(uuid,uuid),
 public.push_finish(uuid,uuid,text,text,int,boolean) to service_role;
notify pgrst,'reload schema';
commit;
