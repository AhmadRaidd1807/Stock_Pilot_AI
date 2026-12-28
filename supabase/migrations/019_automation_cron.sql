-- Jalankan di Supabase SQL Editor sesudah 018. Aman dijalankan ulang (nama job sama akan diperbarui).
create extension if not exists pg_cron;
select cron.schedule('stockpilot-automation', '*/5 * * * *', 'select public.automation_tick()');

-- Cek hasil:   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
-- Mematikan:   select cron.unschedule('stockpilot-automation');
