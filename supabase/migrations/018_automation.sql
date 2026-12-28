-- Phase 7: otomasi (penjadwal, pemantauan, notifikasi, riwayat job, retry).
-- Butuh 001, 004, 005, 007 dan 008_procurement. Jalankan sekali, lalu 019_automation_cron.sql.
begin;

do $$ begin
  if to_regclass('public.schedules') is null or to_regclass('public.po_receipts') is null then
    raise exception 'Terapkan dahulu 007_schedules.sql dan 008_procurement.sql';
  end if;
end $$;

-- Jadwal hanya berlaku sejak dibuat/diubah: tidak ada eksekusi mundur.
alter table public.schedules add column effective_from timestamptz not null default now();

create function public.schedule_effective_from() returns trigger language plpgsql set search_path='' as $$
begin
  if tg_op='INSERT' or (new.frequency,new.run_time,new.run_day,new.active)
       is distinct from (old.frequency,old.run_time,old.run_day,old.active) then
    new.effective_from := now();
  else
    new.effective_from := old.effective_from;
  end if;
  return new;
end $$;
create trigger trg_schedules_effective before insert or update on public.schedules
for each row execute function public.schedule_effective_from();

create table public.automation_settings (
  id boolean primary key default true check (id),
  timezone text not null default 'Asia/Jakarta' check (timezone in ('Asia/Jakarta','Asia/Makassar','Asia/Jayapura')),
  monitoring_enabled boolean not null default true,
  expiry_warning_days int not null default 30 check (expiry_warning_days between 1 and 365),
  max_attempts int not null default 3 check (max_attempts between 1 and 5),
  ai_daily_limit int not null default 5 check (ai_daily_limit between 0 and 50),
  ai_used_on date,
  ai_used int not null default 0,
  last_tick_at timestamptz
);
insert into public.automation_settings default values;

create table public.job_runs (
  id uuid primary key default gen_random_uuid(),
  schedule_id uuid references public.schedules(id) on delete set null,
  name text not null,
  task_type text not null,
  trigger text not null check (trigger in ('jadwal','manual')),
  scheduled_for timestamptz not null default now(),
  status text not null default 'queued' check (status in ('queued','retry','succeeded','failed')),
  attempts int not null default 0,
  next_attempt_at timestamptz,
  summary text,
  error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz,
  unique (schedule_id, scheduled_for)          -- pencegahan job ganda
);
create index job_runs_recent on public.job_runs (created_at desc);
create index job_runs_pending on public.job_runs (next_attempt_at) where status in ('queued','retry');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('stok','kedaluwarsa','anomali','draft_po','briefing','mingguan','laporan','kegagalan')),
  severity text not null default 'info' check (severity in ('info','warning','critical')),
  title text not null,
  body text not null,
  audience text[] not null check (audience <@ array['owner','admin','staf']::text[]),
  dedupe_key text,
  ai_summary text,
  ai_requested_at timestamptz,
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index notifications_open_key on public.notifications (dedupe_key) where resolved_at is null;
create index notifications_recent on public.notifications (created_at desc);

create table public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

alter table public.automation_settings enable row level security;
alter table public.job_runs enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_reads enable row level security;
create policy automation_settings_read on public.automation_settings for select to authenticated using (public.is_manager());
create policy job_runs_read on public.job_runs for select to authenticated using (public.is_manager());
create policy notifications_read on public.notifications for select to authenticated using (public.auth_role()::text = any(audience));
create policy notification_reads_own on public.notification_reads for select to authenticated using (user_id = auth.uid());
revoke all on public.automation_settings, public.job_runs, public.notifications, public.notification_reads from public, anon, authenticated;
grant select on public.automation_settings, public.job_runs, public.notifications, public.notification_reads to authenticated;

-- ===== Fungsi internal (tidak dapat dipanggil klien) =====

create function public.automation_notify(p_kind text,p_severity text,p_title text,p_body text,p_audience text[],p_key text)
returns integer language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  insert into public.notifications(kind,severity,title,body,audience,dedupe_key)
  values(p_kind,p_severity,p_title,p_body,p_audience,p_key)
  on conflict (dedupe_key) where resolved_at is null do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.automation_slot(p_frequency text,p_time time,p_day text,p_zone text,p_now timestamptz)
returns timestamptz language plpgsql stable set search_path='' as $$
declare
  local_now timestamp := p_now at time zone p_zone;
  today date := (p_now at time zone p_zone)::date;
  target int := pg_catalog.array_position(array['senin','selasa','rabu','kamis','jumat','sabtu','minggu'], lower(p_day));
  d date; m date;
begin
  if p_frequency='harian' then
    d := today;
    if d + p_time > local_now then d := d - 1; end if;
  elsif target is null then
    return null;
  elsif p_frequency='mingguan' then
    d := today - ((extract(isodow from today)::int - target + 7) % 7);
    if d + p_time > local_now then d := d - 7; end if;
  else  -- bulanan: hari tersebut yang pertama pada tiap bulan
    m := date_trunc('month', today)::date;
    d := m + ((target - extract(isodow from m)::int + 7) % 7);
    if d + p_time > local_now then
      m := (m - interval '1 month')::date;
      d := m + ((target - extract(isodow from m)::int + 7) % 7);
    end if;
  end if;
  return (d + p_time) at time zone p_zone;
end $$;

create function public.automation_check_stock() returns integer language plpgsql security definer set search_path='' as $$
declare r record; n integer := 0;
begin
  update public.notifications x set resolved_at=now()
   where x.resolved_at is null and x.dedupe_key like 'stok:%' and not exists (
     select 1 from public.products p where x.dedupe_key =
       'stok:' || p.id || ':' || case when p.stock=0 then 'habis' else 'rendah' end
       and p.stock <= p.min_stock);
  for r in select id,name,unit,stock,min_stock from public.products where stock<=min_stock order by stock,name loop
    n := n + public.automation_notify('stok', case when r.stock=0 then 'critical' else 'warning' end,
      case when r.stock=0 then 'Stok habis: ' else 'Stok rendah: ' end || r.name,
      format('Sisa %s %s, batas minimum %s.', r.stock, r.unit, r.min_stock),
      array['owner','admin','staf'], 'stok:' || r.id || ':' || case when r.stock=0 then 'habis' else 'rendah' end);
  end loop;
  return n;
end $$;

create function public.automation_check_expiry() returns integer language plpgsql security definer set search_path='' as $$
declare r record; n integer := 0; cfg public.automation_settings; today date;
begin
  select * into cfg from public.automation_settings;
  today := (now() at time zone cfg.timezone)::date;
  update public.notifications x set resolved_at=now()
   where x.resolved_at is null and x.dedupe_key like 'exp:%' and not exists (
     select 1 from public.product_batches b where b.qty>0 and b.expiry_date <= today + cfg.expiry_warning_days
       and x.dedupe_key = 'exp:' || b.id || ':' || case when b.expiry_date<today then 'lewat' else 'dekat' end);
  for r in select b.id,b.batch_code,b.qty,b.expiry_date,p.name,p.unit
           from public.product_batches b join public.products p on p.id=b.product_id
           where b.qty>0 and b.expiry_date <= today + cfg.expiry_warning_days order by b.expiry_date loop
    n := n + public.automation_notify('kedaluwarsa', case when r.expiry_date<today then 'critical' else 'warning' end,
      case when r.expiry_date<today then 'Sudah kedaluwarsa: ' else 'Segera kedaluwarsa: ' end || r.name,
      format('Batch %s, %s %s, tanggal kedaluwarsa %s.', r.batch_code, r.qty, r.unit, to_char(r.expiry_date,'DD-MM-YYYY')),
      array['staf','admin','owner'], 'exp:' || r.id || ':' || case when r.expiry_date<today then 'lewat' else 'dekat' end);
  end loop;
  return n;
end $$;

-- Aturan sederhana dan dapat dijelaskan, bukan model ML.
create function public.automation_check_anomaly() returns integer language plpgsql security definer set search_path='' as $$
declare r record; n integer := 0; zone text; today date;
begin
  select timezone into zone from public.automation_settings;
  today := (now() at time zone zone)::date;
  -- Lonjakan: >= 10 unit dan >= 3x rata-rata hari berpenjualan (min. 5 hari dalam 30 hari).
  for r in
    with daily as (select product_id, sold_on, sum(qty) q from public.sales
                   where sold_on between today-30 and today group by 1,2),
    base as (select product_id, avg(q) a from daily where sold_on<today group by 1 having count(*)>=5)
    select p.id,p.name,p.unit,d.q,b.a from daily d join base b using(product_id)
    join public.products p on p.id=d.product_id where d.sold_on=today and d.q>=10 and d.q>=3*b.a
  loop
    n := n + public.automation_notify('anomali','warning','Lonjakan penjualan: '||r.name,
      format('Terjual %s %s hari ini, sekitar %s kali rata-rata hari berpenjualan (%s).',
             r.q, r.unit, round(r.q/r.a,1), round(r.a,1)),
      array['owner'], 'anomali:jual:'||r.id||':'||today);
  end loop;
  -- Penyesuaian stok besar dalam 24 jam terakhir.
  for r in select m.id,m.qty,m.reason,p.name,p.unit from public.stock_movements m
           join public.products p on p.id=m.product_id
           where m.type='adjustment' and m.created_at > now()-interval '24 hours'
             and abs(m.qty) >= greatest(10, ceil((p.stock - m.qty) * 0.2))
  loop
    n := n + public.automation_notify('anomali','warning','Penyesuaian stok besar: '||r.name,
      format('Penyesuaian %s %s. Alasan tercatat: %s.', r.qty, r.unit, coalesce(r.reason,'-')),
      array['owner'], 'anomali:sesuai:'||r.id);
  end loop;
  return n;
end $$;

-- Draft saja. Persetujuan tetap lewat akun Owner (decide_po_reviewed).
create function public.automation_draft_po(p_run uuid) returns text language plpgsql security definer set search_path='' as $$
declare s record; po_id uuid; po_code text; orders int := 0; lines int := 0; n int; codes text[] := '{}';
begin
  for s in select distinct p.supplier_id, sp.name from public.products p
           join public.suppliers sp on sp.id=p.supplier_id where p.stock<p.min_stock order by p.supplier_id loop
    perform pg_advisory_xact_lock(hashtext(s.supplier_id::text));   -- kunci yang sama dengan create_po_draft
    po_id := null; n := 0;
    declare item record; begin
      for item in
        select p.id, p.stock, p.buy_price, greatest(p.min_stock - p.stock, sp.moq) as qty
        from public.products p join public.suppliers sp on sp.id=p.supplier_id
        where p.supplier_id=s.supplier_id and p.stock<p.min_stock
          and greatest(p.min_stock - p.stock, sp.moq) <= 100000
          and not exists (select 1 from public.po_outstanding o where o.product_id=p.id
                          and (o.remaining>0 or o.proposed>0 or o.awaiting_order>0))
          -- jangan usulkan ulang barang yang baru ditolak Owner
          and not exists (select 1 from public.purchase_order_items i join public.purchase_orders o on o.id=i.po_id
                          where i.product_id=p.id and o.status='rejected' and o.decided_at > now()-interval '7 days')
        order by p.stock - p.min_stock, p.id limit 100
      loop
        if po_id is null then
          insert into public.purchase_orders(supplier_id,reason,created_by_ai)
            values(s.supplier_id,'Draft otomatis: stok di bawah batas minimum',true)
            returning id, code into po_id, po_code;
          orders := orders + 1; codes := codes || po_code;
        end if;
        insert into public.purchase_order_items(po_id,product_id,qty,unit_cost,stock_snapshot)
          values(po_id,item.id,item.qty,item.buy_price,item.stock);
        n := n + 1;
      end loop;
    end;
    if po_id is not null then
      lines := lines + n;
      perform public.automation_notify('draft_po','info','Draft '||po_code||' menunggu persetujuan',
        format('%s barang dari %s. Periksa di halaman Persetujuan PO.', n, s.name),
        array['owner'], 'po:'||po_id);
    end if;
  end loop;
  if orders=0 then return 'Tidak ada barang baru yang perlu dibuatkan draft.'; end if;
  return format('%s draft (%s), %s barang. Menunggu persetujuan Owner.', orders, array_to_string(codes,', '), lines);
end $$;

create function public.automation_report(p_kind text,p_run uuid) returns text language plpgsql security definer set search_path='' as $$
declare
  zone text; today date; span int; body text; title text; key text;
  total numeric; units bigint; trx bigint; previous numeric; top text; empty int; low int; drafts int; expiring int; moves text; warn int;
begin
  select timezone, expiry_warning_days into zone, warn from public.automation_settings;
  today := (now() at time zone zone)::date;
  if p_kind='pergerakan' then
    select coalesce(string_agg(format('%s: %s catatan, %s unit', t, c, q), '; '), 'Tidak ada pergerakan') into moves
      from (select case type when 'in' then 'Masuk' when 'out' then 'Keluar' else 'Penyesuaian' end t,
                   count(*) c, sum(abs(qty)) q from public.stock_movements
            where created_at >= ((today-6)::timestamp at time zone zone) group by 1 order by 1) x;
    perform public.automation_notify('laporan','info','Rekap pergerakan stok 7 hari', moves||'.',
      array['owner','admin'], 'run:'||p_run);
    return moves||'.';
  end if;
  span := case when p_kind='harian' then 1 else 7 end;
  -- Briefing harian merangkum kemarin (hari penuh); lainnya 7 hari penuh terakhir.
  select coalesce(sum(qty*unit_price),0), coalesce(sum(qty),0), count(*) into total, units, trx
    from public.sales where sold_on between today-span and today-1;
  select coalesce(sum(qty*unit_price),0) into previous from public.sales where sold_on between today-2*span and today-span-1;
  select string_agg(name||' ('||q||')', ', ') into top from (
    select p.name, sum(s.qty) q from public.sales s join public.products p on p.id=s.product_id
    where s.sold_on between today-span and today-1 group by p.id,p.name order by q desc, p.name limit 3) x;
  select count(*) filter (where stock=0), count(*) filter (where stock>0 and stock<=min_stock) into empty, low from public.products;
  select count(*) into drafts from public.purchase_orders where status='draft';
  select count(*) into expiring from public.product_batches where qty>0 and expiry_date <= today+warn;
  body := format(E'Penjualan tercatat %s: Rp%s, %s unit dari %s transaksi (periode sebelumnya Rp%s).\nProduk terlaris: %s.\nStok habis %s, stok rendah %s.\nBatch kedaluwarsa atau mendekati: %s.\nDraft PO menunggu persetujuan: %s.',
    case when span=1 then 'kemarin' else '7 hari terakhir' end,
    replace(to_char(total,'FM999,999,999,999,990'),',','.'), units, trx,
    replace(to_char(previous,'FM999,999,999,999,990'),',','.'), coalesce(top,'belum ada'), empty, low, expiring, drafts);
  title := case p_kind when 'harian' then 'Briefing harian' when 'mingguan' then 'Ringkasan bisnis mingguan'
           else 'Ringkasan penjualan' end || ' ' || to_char(today,'DD-MM-YYYY');
  key := 'run:'||p_run;
  perform public.automation_notify(case p_kind when 'harian' then 'briefing' when 'mingguan' then 'mingguan' else 'laporan' end,
    'info', title, body, array['owner','admin'], key);
  return 'Laporan dikirim ke pusat notifikasi.';
end $$;

create function public.automation_execute(p_run uuid) returns void language plpgsql security definer set search_path='' as $$
declare j public.job_runs; result text; limit_tries int; problem text;
begin
  select * into j from public.job_runs where id=p_run and status in ('queued','retry') for update skip locked;
  if not found then return; end if;
  select max_attempts into limit_tries from public.automation_settings;
  if j.task_type not in ('Cek stok rendah','Peringatan kedaluwarsa batch','Ringkasan penjualan','Buat draft PO otomatis',
       'Rekap pergerakan stok','Deteksi anomali stok','Briefing harian','Ringkasan bisnis mingguan') then
    update public.job_runs set status='failed', attempts=attempts+1, finished_at=now(), next_attempt_at=null,
      error='Jenis tugas tidak dikenali. Pilih ulang jenis tugas pada jadwal.' where id=p_run;
    return;
  end if;
  begin  -- subtransaksi: kegagalan membatalkan hasil parsial job ini saja
    case j.task_type
      when 'Cek stok rendah' then result := format('%s peringatan stok baru.', public.automation_check_stock());
      when 'Peringatan kedaluwarsa batch' then result := format('%s peringatan kedaluwarsa baru.', public.automation_check_expiry());
      when 'Deteksi anomali stok' then result := format('%s anomali baru.', public.automation_check_anomaly());
      when 'Buat draft PO otomatis' then result := public.automation_draft_po(p_run);
      when 'Briefing harian' then result := public.automation_report('harian',p_run);
      when 'Ringkasan bisnis mingguan' then result := public.automation_report('mingguan',p_run);
      when 'Ringkasan penjualan' then result := public.automation_report('penjualan',p_run);
      else result := public.automation_report('pergerakan',p_run);
    end case;
    update public.job_runs set status='succeeded', attempts=attempts+1, summary=result, error=null,
      finished_at=now(), next_attempt_at=null where id=p_run;
    update public.schedules set last_run_at=now() where id=j.schedule_id;
    insert into public.audit_logs(actor_label,action,entity,description)
      values('StockPilot AI','AUTOMATION_RUN',left(j.name,200),left(result,300));
  exception when others then
    get stacked diagnostics problem = message_text;
    update public.job_runs set attempts=attempts+1, error=left(problem,300),
      status=case when attempts+1 < limit_tries then 'retry' else 'failed' end,
      next_attempt_at=case when attempts+1 < limit_tries then now() + (attempts+1)*interval '5 minutes' end,
      finished_at=case when attempts+1 >= limit_tries then now() end
      where id=p_run;
    if j.attempts+1 >= limit_tries then
      perform public.automation_notify('kegagalan','critical','Tugas otomatis gagal: '||j.name,
        'Sudah dicoba '||(j.attempts+1)||' kali. Lihat riwayat di halaman Jadwal Otomatis.',
        array['owner','admin'], 'gagal:'||p_run);
    end if;
  end;
end $$;

-- ===== Titik masuk =====

-- Dipanggil pg_cron setiap 5 menit.
create function public.automation_tick(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path='' as $$
declare cfg public.automation_settings; s public.schedules; slot timestamptz; r record; done int := 0; problem text;
begin
  if not pg_try_advisory_xact_lock(214022491,18001) then return 0; end if;
  update public.automation_settings set last_tick_at=now() returning * into cfg;
  for s in select * from public.schedules where active loop
    slot := public.automation_slot(s.frequency, s.run_time, s.run_day, cfg.timezone, p_now);
    -- hanya slot terbaru: penjadwal yang sempat mati tidak membanjiri antrean
    if slot is not null and slot >= s.effective_from then
      insert into public.job_runs(schedule_id,name,task_type,trigger,scheduled_for)
        values(s.id,s.name,s.task_type,'jadwal',slot) on conflict (schedule_id,scheduled_for) do nothing;
    end if;
  end loop;
  for r in select id from public.job_runs where status='queued' or (status='retry' and next_attempt_at<=p_now)
           order by scheduled_for limit 20 loop
    perform public.automation_execute(r.id);
    done := done + 1;
  end loop;
  if cfg.monitoring_enabled then
    begin
      perform public.automation_check_stock();
      perform public.automation_check_expiry();
      perform public.automation_check_anomaly();
    exception when others then
      get stacked diagnostics problem = message_text;
      perform public.automation_notify('kegagalan','critical','Pemantauan otomatis gagal', left(problem,300),
        array['owner','admin'], 'gagal:pantau');
    end;
  end if;
  return done;
end $$;

create function public.automation_run_now(p_schedule uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare s public.schedules; run uuid;
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  select * into s from public.schedules where id=p_schedule for update;
  if not found then raise sqlstate 'PT404' using message='Jadwal tidak ditemukan'; end if;
  -- klik ganda dalam 30 detik tidak membuat job kedua
  select id into run from public.job_runs where schedule_id=p_schedule and trigger='manual'
     and created_at > now()-interval '30 seconds' order by created_at desc limit 1;
  if run is null then
    insert into public.job_runs(schedule_id,name,task_type,trigger,scheduled_for)
      values(s.id,s.name,s.task_type,'manual',clock_timestamp()) returning id into run;
    perform public.automation_execute(run);
  end if;
  return (select to_jsonb(j) from public.job_runs j where j.id=run);
end $$;

create function public.automation_retry(p_run uuid) returns jsonb language plpgsql security definer set search_path='' as $$
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  update public.job_runs set status='queued', attempts=0, error=null, finished_at=null where id=p_run and status='failed';
  if not found then raise sqlstate 'PT409' using message='Hanya job gagal yang dapat diulang'; end if;
  update public.notifications set resolved_at=now() where dedupe_key='gagal:'||p_run and resolved_at is null;
  perform public.automation_execute(p_run);
  return (select to_jsonb(j) from public.job_runs j where j.id=p_run);
end $$;

create function public.automation_update_settings(p_timezone text,p_monitoring boolean,p_expiry int,p_attempts int,p_ai_limit int)
returns void language plpgsql security definer set search_path='' as $$
begin
  if public.auth_role() is distinct from 'owner' then raise insufficient_privilege; end if;
  update public.automation_settings set timezone=p_timezone, monitoring_enabled=p_monitoring,
    expiry_warning_days=p_expiry, max_attempts=p_attempts, ai_daily_limit=p_ai_limit where id;
  insert into public.audit_logs(actor_id,actor_label,action,entity,description)
    select auth.uid(), full_name, 'AUTOMATION_SETTINGS_UPDATED', 'Otomasi', 'Pengaturan otomasi diubah'
    from public.profiles where id=auth.uid();
end $$;

create function public.list_notifications(p_limit int default 20,p_offset int default 0,p_unread boolean default false)
returns jsonb language sql stable security invoker set search_path='' as $$
  with visible as (
    select n.*, r.notification_id is not null as is_read from public.notifications n
    left join public.notification_reads r on r.notification_id=n.id and r.user_id=auth.uid()
    where n.resolved_at is null
  )
  select jsonb_build_object(
    'unread', (select count(*) from visible where not is_read),
    'items', coalesce((select jsonb_agg(to_jsonb(x) - 'dedupe_key' - 'audience' - 'ai_requested_at' order by x.created_at desc, x.id)
      from (select * from visible where not p_unread or not is_read order by created_at desc, id
            limit least(greatest(p_limit,1),100) offset greatest(p_offset,0)) x), '[]'::jsonb))
$$;

create function public.mark_notifications_read(p_ids uuid[] default null) returns integer
language plpgsql security definer set search_path='' as $$
declare n integer;
begin
  if public.auth_role() is null then raise insufficient_privilege; end if;
  insert into public.notification_reads(notification_id,user_id)
    select id, auth.uid() from public.notifications
    where resolved_at is null and public.auth_role()::text = any(audience) and (p_ids is null or id=any(p_ids))
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Kuota AI dipesan sebelum provider dipanggil, sehingga biaya terbatas per hari.
create function public.reserve_ai_summary(p_id uuid) returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg public.automation_settings; n public.notifications; today date;
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  select * into cfg from public.automation_settings for update;
  select * into n from public.notifications where id=p_id and public.auth_role()::text = any(audience)
     and kind in ('briefing','mingguan','laporan') for update;
  if not found then raise sqlstate 'PT404' using message='Laporan tidak ditemukan'; end if;
  if n.ai_summary is not null then return jsonb_build_object('summary',n.ai_summary,'body',n.body); end if;
  if n.ai_requested_at > now()-interval '1 minute' then raise sqlstate 'PT409' using message='Ringkasan sedang dibuat'; end if;
  today := (now() at time zone cfg.timezone)::date;
  if (case when cfg.ai_used_on=today then cfg.ai_used else 0 end) >= cfg.ai_daily_limit then
    raise sqlstate 'PT429' using message='Batas ringkasan AI hari ini tercapai';
  end if;
  update public.automation_settings set ai_used=case when ai_used_on=today then ai_used+1 else 1 end, ai_used_on=today where id;
  update public.notifications set ai_requested_at=now() where id=p_id;
  return jsonb_build_object('summary',null,'body',n.body);
end $$;

create function public.save_ai_summary(p_id uuid,p_text text) returns void language plpgsql security definer set search_path='' as $$
begin
  if not public.is_manager() then raise insufficient_privilege; end if;
  update public.notifications set ai_summary=left(p_text,1500)
   where id=p_id and ai_summary is null and ai_requested_at > now()-interval '5 minutes'
     and public.auth_role()::text = any(audience);
  if not found then raise sqlstate 'PT409' using message='Permintaan ringkasan sudah kedaluwarsa'; end if;
end $$;

-- Fungsi internal tertutup; hanya titik masuk yang diberi EXECUTE.
revoke all on function
  public.schedule_effective_from(), public.automation_notify(text,text,text,text,text[],text),
  public.automation_slot(text,time,text,text,timestamptz), public.automation_check_stock(),
  public.automation_check_expiry(), public.automation_check_anomaly(), public.automation_draft_po(uuid),
  public.automation_report(text,uuid), public.automation_execute(uuid), public.automation_tick(timestamptz),
  public.automation_run_now(uuid), public.automation_retry(uuid),
  public.automation_update_settings(text,boolean,int,int,int), public.list_notifications(int,int,boolean),
  public.mark_notifications_read(uuid[]), public.reserve_ai_summary(uuid), public.save_ai_summary(uuid,text)
from public, anon, authenticated;
grant execute on function public.automation_run_now(uuid), public.automation_retry(uuid),
  public.automation_update_settings(text,boolean,int,int,int), public.list_notifications(int,int,boolean),
  public.mark_notifications_read(uuid[]), public.reserve_ai_summary(uuid), public.save_ai_summary(uuid,text)
to authenticated;

notify pgrst, 'reload schema';
commit;
