-- DISPOSABLE DATABASE ONLY; psql with ON_ERROR_STOP and three existing test profile UUIDs:
-- -v owner_id=... -v admin_id=... -v staff_id=...
-- In the same connection first SET stockpilot.disposable_test='I_UNDERSTAND_DISPOSABLE_ONLY';
-- This test temporarily changes grants inside a transaction and rolls them back.
-- Never run on shared Supabase. The opt-in is not proof a database is disposable.
BEGIN;
DO $$ BEGIN
  IF current_setting('stockpilot.disposable_test',true) IS DISTINCT FROM 'I_UNDERSTAND_DISPOSABLE_ONLY' THEN
    RAISE EXCEPTION 'Disposable database and explicit opt-in required';
  END IF;
END $$;
SELECT set_config('stockpilot.qa_owner', :'owner_id', true);
SELECT set_config('stockpilot.qa_admin', :'admin_id', true);
SELECT set_config('stockpilot.qa_staff', :'staff_id', true);
REVOKE SELECT ON public.products,public.sales FROM PUBLIC,anon,authenticated;
REVOKE SELECT (buy_price) ON public.products FROM PUBLIC,anon,authenticated;
REVOKE SELECT (unit_price) ON public.sales FROM PUBLIC,anon,authenticated;
DO $$ BEGIN
  IF has_column_privilege('authenticated','public.products','buy_price','SELECT') OR
     has_column_privilege('authenticated','public.sales','unit_price','SELECT') THEN
    RAISE EXCEPTION 'Inherited grant prevents restricted-grant simulation';
  END IF;
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_staff'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_staff'),'role','authenticated')::text,true);
DO $$
DECLARE result jsonb; rejected boolean:=false;
BEGIN
  IF public.auth_role()::text IS DISTINCT FROM 'staf' THEN RAISE EXCEPTION 'Invalid staff fixture'; END IF;
  result:=public.inventory_summary(7,30);
  IF result->'value' IS DISTINCT FROM 'null'::jsonb OR result->'revenue' IS DISTINCT FROM 'null'::jsonb THEN
    RAISE EXCEPTION 'Financial totals disclosed to staff'; END IF;
  IF jsonb_array_length(result->'trend') <> 7 THEN RAISE EXCEPTION 'Trend length mismatch'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(result->'attention') a WHERE
      (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a) k) IS DISTINCT FROM ARRAY['min_stock','name','sku','stock']) OR
     EXISTS (SELECT 1 FROM jsonb_array_elements(result->'activities') a WHERE
      (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a) k) IS DISTINCT FROM ARRAY['created_at','name','qty','type']) OR
     EXISTS (SELECT 1 FROM jsonb_array_elements(result->'trend') a WHERE
      (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(a) k) IS DISTINCT FROM ARRAY['day','keluar','masuk','terjual']) THEN
    RAISE EXCEPTION 'Unexpected nested field'; END IF;
  BEGIN PERFORM public.inventory_summary(NULL,30); EXCEPTION WHEN raise_exception THEN rejected:=true; END;
  IF NOT rejected THEN RAISE EXCEPTION 'Null days accepted'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_owner'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_owner'),'role','authenticated')::text,true);
DO $$ DECLARE result jsonb; BEGIN
  IF public.auth_role()::text IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Invalid owner fixture'; END IF;
  result:=public.inventory_summary(7,30);
  IF jsonb_typeof(result->'value') IS DISTINCT FROM 'string' OR jsonb_typeof(result->'revenue') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Owner financial metrics unavailable'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_admin'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_admin'),'role','authenticated')::text,true);
DO $$ DECLARE result jsonb; BEGIN
  IF public.auth_role()::text IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Invalid admin fixture'; END IF;
  result:=public.inventory_summary(7,30);
  IF jsonb_typeof(result->'value') IS DISTINCT FROM 'string' OR jsonb_typeof(result->'revenue') IS DISTINCT FROM 'string' THEN
    RAISE EXCEPTION 'Admin financial metrics unavailable'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
