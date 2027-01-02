-- Run ONLY on a disposable local Supabase database after 022. Entire fixture is rolled back.
-- This script never calls an HTTP provider.
begin;
do $$
declare a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); sid uuid; second_sid uuid;
 n uuid; job uuid; token uuid; claims jsonb; d jsonb; first_id uuid; failed boolean;
begin
 perform set_config('request.jwt.claim.sub','',true);
 failed:=false;
 begin perform public.push_manage('devices'); exception when insufficient_privilege then failed:=true; end;
 if not failed then raise exception 'Unauthenticated RPC accepted'; end if;
 if has_table_privilege('authenticated','public.push_subscriptions','SELECT')
  or has_table_privilege('authenticated','public.push_deliveries','SELECT')
  or has_function_privilege('authenticated','public.push_claim(integer,integer)','EXECUTE')
  or has_function_privilege('anon','public.push_manage(text,jsonb)','EXECUTE') then
  raise exception 'Least privilege failed';
 end if;
 if not has_function_privilege('authenticated','public.push_manage(text,jsonb)','EXECUTE') then
  raise exception 'User RPC grant missing';
 end if;
 insert into auth.users(id,email,raw_user_meta_data) values(a,'phase8-a@example.invalid','{}'),(b,'phase8-b@example.invalid','{}');
 update public.profiles set role='admin' where id=a;
 update public.profiles set role='staf' where id=b;
 perform set_config('request.jwt.claim.sub',a::text,true);
 d:=jsonb_build_object('endpoint','https://fcm.googleapis.com/test/'||a,
  'p256dh',repeat('A',87),'auth',repeat('A',22),'device_name','Fixture');
 sid:=(public.push_manage('subscribe',d)->>'id')::uuid;
 first_id:=(public.push_manage('subscribe',d)->>'id')::uuid;
 if first_id<>sid then raise exception 'Registration not idempotent'; end if;
 second_sid:=(public.push_manage('subscribe',d||jsonb_build_object('endpoint','https://fcm.googleapis.com/test/'||b))->>'id')::uuid;
 if jsonb_array_length(public.push_manage('devices'))<>2 then raise exception 'Multi-device failed'; end if;
 insert into public.notifications(kind,title,body,audience) values('stok','Before opt-in','Fixture',array['admin']) returning id into n;
 if exists(select 1 from public.push_deliveries where notification_id=n) then raise exception 'Opt-out ignored'; end if;
 perform public.push_manage('update_preferences','{"push_enabled":true}');
 if exists(select 1 from public.push_deliveries where notification_id=n) then raise exception 'Historical backfill detected'; end if;
 perform public.push_manage('test',jsonb_build_object('id',sid));
 perform public.push_manage('test',jsonb_build_object('id',sid));
 perform public.push_manage('test',jsonb_build_object('id',sid));
 failed:=false;
 begin perform public.push_manage('test',jsonb_build_object('id',sid)); exception when sqlstate 'PT429' then failed:=true; end;
 if not failed then raise exception 'Test rate limit missing'; end if;
 perform set_config('request.jwt.claim.sub',b::text,true);
 failed:=false;
 begin perform public.push_manage('subscribe',d); exception when sqlstate 'PT409' then failed:=true; end;
 if not failed then raise exception 'Cross-account ownership accepted'; end if;
 failed:=false;
 begin perform public.push_manage('delete',jsonb_build_object('id',sid)); exception when sqlstate 'PT404' then failed:=true; end;
 if not failed then raise exception 'Cross-account device deletion accepted'; end if;
 insert into public.notifications(kind,title,body,audience) values('stok','Fixture','Private content',array['admin']) returning id into n;
 if (select count(*) from public.push_deliveries where notification_id=n)<>2 then raise exception 'Audience enqueue failed'; end if;
 perform public.push_enqueue(n);
 if (select count(*) from public.push_deliveries where notification_id=n)<>2 then raise exception 'Deduplication failed'; end if;
 select id into job from public.push_deliveries where notification_id=n and subscription_id=sid;
 if not public.push_eligible(job) then raise exception 'Eligible user rejected'; end if;
 update auth.users set banned_until=now()+interval '1 day' where id=a;
 if public.push_eligible(job) then raise exception 'Banned user accepted'; end if;
 update auth.users set banned_until=null where id=a;
 update public.profiles set role='staf' where id=a;
 if public.push_eligible(job) then raise exception 'Role change ignored'; end if;
 update public.profiles set role='admin' where id=a;
 perform set_config('request.jwt.claim.sub',a::text,true);
 perform public.push_manage('update_preferences','{"stock_alerts":false}');
 if public.push_eligible(job) then raise exception 'Preference ignored'; end if;
 perform public.push_manage('update_preferences','{"stock_alerts":true}');
 update public.notifications set resolved_at=now() where id=n;
 if public.push_eligible(job) then raise exception 'Resolved notification accepted'; end if;
 update public.notifications set resolved_at=null where id=n;
 -- Isolate this transaction's fixtures from any pre-existing local fixture queue.
 update public.push_deliveries set next_attempt_at=now()+interval '1 day' where id<>job;
 claims:=public.push_claim(1,5);
 if jsonb_array_length(claims)<>1 or (claims->0->>'id')::uuid<>job then raise exception 'Claim failed'; end if;
 token:=(claims->0->>'lease_token')::uuid;
 if jsonb_array_length(public.push_claim(1,5))<>0 then raise exception 'Lease double claimed'; end if;
 if public.push_finish(job,gen_random_uuid(),'sent','',1,false) then raise exception 'Stale token accepted'; end if;
 update public.push_deliveries set processing_started_at=now()-interval '3 minutes' where id=job;
 claims:=public.push_claim(1,5);
 if (claims->0->>'lease_token')::uuid=token or (claims->0->>'attempts')::int<>2 then raise exception 'Expired lease not recovered'; end if;
 token:=(claims->0->>'lease_token')::uuid;
 perform public.push_manage('unsubscribe',jsonb_build_object('endpoint',d->>'endpoint'));
 if public.push_prepare(job,token) is not null then raise exception 'Logout did not skip delivery'; end if;
 if (select status from public.push_deliveries where id=job)<>'skipped' then raise exception 'Skip state missing'; end if;
 select id into job from public.push_deliveries where subscription_id=second_sid and notification_id=n;
 update public.push_deliveries set status='processing',attempts=5,processing_started_at=now()-interval '3 minutes' where id=job;
 perform public.push_claim(1,5);
 if (select status from public.push_deliveries where id=job)<>'failed' then raise exception 'Attempt cap ignored'; end if;
 -- Inactive endpoint can transfer without carrying prior user's queue.
 perform set_config('request.jwt.claim.sub',b::text,true);
 perform public.push_manage('subscribe',d);
 if exists(select 1 from public.push_deliveries where subscription_id=sid) then raise exception 'Queue crossed account switch'; end if;
 raise notice 'Phase 8 transactional assertions passed (rollback follows)';
end $$;
rollback;
