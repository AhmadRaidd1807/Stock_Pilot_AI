-- Jadwal Otomatis (scheduler config) — jalankan di Supabase SQL Editor
BEGIN;

CREATE TABLE IF NOT EXISTS public.schedules (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name         text NOT NULL CHECK (char_length(trim(name)) BETWEEN 1 AND 120),
  task_type    text NOT NULL CHECK (char_length(trim(task_type)) BETWEEN 1 AND 120),
  frequency    text NOT NULL CHECK (frequency IN ('harian', 'mingguan', 'bulanan')),
  run_time     time NOT NULL,
  run_day      text, -- hari acuan untuk mingguan/bulanan (mis. Senin); boleh NULL untuk harian
  active       boolean NOT NULL DEFAULT true,
  last_run_at  timestamptz,
  note         text,
  created_by   uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schedules_run_day_check CHECK (
    (frequency = 'harian' AND (run_day IS NULL OR char_length(trim(run_day)) <= 20))
    OR (frequency IN ('mingguan', 'bulanan') AND run_day IS NOT NULL AND char_length(trim(run_day)) BETWEEN 1 AND 20)
  )
);

CREATE INDEX IF NOT EXISTS schedules_active_run_time_idx ON public.schedules (active, run_time);
CREATE INDEX IF NOT EXISTS schedules_created_at_idx ON public.schedules (created_at DESC);

-- updated_at otomatis
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_schedules_updated_at ON public.schedules;
CREATE TRIGGER trg_schedules_updated_at
BEFORE UPDATE ON public.schedules
FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.schedules ENABLE ROW LEVEL SECURITY;

-- Jadwal hanya untuk Owner/Admin (sesuai nav: role OA)
DROP POLICY IF EXISTS schedules_select_manager ON public.schedules;
CREATE POLICY schedules_select_manager ON public.schedules
FOR SELECT TO authenticated
USING (public.is_manager());

DROP POLICY IF EXISTS schedules_insert_manager ON public.schedules;
CREATE POLICY schedules_insert_manager ON public.schedules
FOR INSERT TO authenticated
WITH CHECK (public.is_manager());

DROP POLICY IF EXISTS schedules_update_manager ON public.schedules;
CREATE POLICY schedules_update_manager ON public.schedules
FOR UPDATE TO authenticated
USING (public.is_manager())
WITH CHECK (public.is_manager());

DROP POLICY IF EXISTS schedules_delete_manager ON public.schedules;
CREATE POLICY schedules_delete_manager ON public.schedules
FOR DELETE TO authenticated
USING (public.is_manager());

GRANT SELECT, INSERT, UPDATE, DELETE ON public.schedules TO authenticated;

COMMIT;
