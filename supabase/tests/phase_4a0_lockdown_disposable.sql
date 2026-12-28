-- DISPOSABLE DATABASE ONLY, AFTER applying 012 to the disposable instance.
-- Fixture writes roll back. This guard is not proof the database is isolated.
-- First SET stockpilot.disposable_test='I_UNDERSTAND_DISPOSABLE_ONLY';
-- Requires privileged psql session with ON_ERROR_STOP=1 and migrations 001–012.
BEGIN;
DO $$
DECLARE own uuid:=gen_random_uuid(); adm uuid:=gen_random_uuid(); staf uuid:=gen_random_uuid();
BEGIN
 IF current_setting('stockpilot.disposable_test',true) IS DISTINCT FROM 'I_UNDERSTAND_DISPOSABLE_ONLY' THEN
   RAISE EXCEPTION 'Disposable-only explicit opt-in required'; END IF;
 INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  (own,own::text||'@example.invalid','{}'::jsonb),
  (adm,adm::text||'@example.invalid','{}'::jsonb),
  (staf,staf::text||'@example.invalid','{}'::jsonb);
 UPDATE public.profiles SET role='owner' WHERE id=own;
 UPDATE public.profiles SET role='admin' WHERE id=adm;
 PERFORM set_config('stockpilot.qa_owner',own::text,true);
 PERFORM set_config('stockpilot.qa_admin',adm::text,true);
 PERFORM set_config('stockpilot.qa_staff',staf::text,true);
 PERFORM set_config('stockpilot.qa_sku',gen_random_uuid()::text,true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_owner'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_owner'),'role','authenticated')::text,true);
DO $$
DECLARE pid uuid; status_value text; product_cost numeric; denied boolean:=false;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Invalid owner fixture'; END IF;
 INSERT INTO public.inventory_products(sku,name,buy_price,min_stock)
 VALUES(current_setting('stockpilot.qa_sku'),'Lockdown QA',12.50,2)
 RETURNING id,stock_status INTO pid,status_value;
 IF pid IS NULL OR status_value IS DISTINCT FROM 'habis' THEN RAISE EXCEPTION 'View create/returning failed'; END IF;
 PERFORM set_config('stockpilot.qa_product',pid::text,true);
 SELECT buy_price INTO product_cost FROM public.manager_product_financials(p_product_id=>pid);
 IF product_cost IS DISTINCT FROM 12.50::numeric THEN RAISE EXCEPTION 'Manager financial RPC mismatch'; END IF;
 BEGIN PERFORM buy_price FROM public.products WHERE id=pid; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Direct product financial SELECT permitted'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_admin'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_admin'),'role','authenticated')::text,true);
DO $$
DECLARE pid uuid:=current_setting('stockpilot.qa_product')::uuid; result_name text; product_cost numeric;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Invalid admin fixture'; END IF;
 UPDATE public.inventory_products SET name='Updated QA',buy_price=17.25 WHERE id=pid RETURNING name INTO result_name;
 IF result_name IS DISTINCT FROM 'Updated QA' THEN RAISE EXCEPTION 'View update/returning failed'; END IF;
 SELECT buy_price INTO product_cost FROM public.manager_product_financials(p_product_id=>pid);
 IF product_cost IS DISTINCT FROM 17.25::numeric THEN RAISE EXCEPTION 'Updated price mismatch'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_staff'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_staff'),'role','authenticated')::text,true);
DO $$
DECLARE pid uuid:=current_setting('stockpilot.qa_product')::uuid; sid uuid:=gen_random_uuid(); denied boolean;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'staf' THEN RAISE EXCEPTION 'Invalid staff fixture'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.inventory_products WHERE id=pid AND name='Updated QA') THEN
   RAISE EXCEPTION 'Staff operational view unavailable'; END IF;
 denied:=false;
 BEGIN PERFORM buy_price FROM public.inventory_products WHERE id=pid; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Staff view financial SELECT permitted'; END IF;
 denied:=false;
 BEGIN PERFORM * FROM public.products WHERE id=pid; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Staff product SELECT * permitted'; END IF;
 denied:=false;
 BEGIN PERFORM public.manager_product_financials(p_product_id=>pid); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Staff financial RPC permitted'; END IF;
 denied:=false;
 BEGIN UPDATE public.profiles SET role='owner' WHERE id=auth.uid(); EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Staff profile role update not rejected'; END IF;
 PERFORM public.inventory_transaction(gen_random_uuid(),'in',pid,4);
 PERFORM public.inventory_transaction(sid,'sale',pid,1,NULL,NULL,20.00,current_date);
 PERFORM set_config('stockpilot.qa_sale',sid::text,true);
 denied:=false;
 BEGIN PERFORM unit_price FROM public.sales WHERE id=sid; EXCEPTION WHEN insufficient_privilege THEN denied:=true; END;
 IF NOT denied THEN RAISE EXCEPTION 'Staff historical sale price SELECT permitted'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.sales WHERE id=sid AND qty=1) THEN RAISE EXCEPTION 'Staff operational sale unavailable'; END IF;
END $$;
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_owner'),true);
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_owner'),'role','authenticated')::text,true);
DO $$
DECLARE cost numeric; sid uuid:=current_setting('stockpilot.qa_sale')::uuid;
BEGIN
 SELECT unit_price INTO cost FROM public.manager_sales_financials(p_sale_id=>sid);
 IF cost IS DISTINCT FROM 20.00::numeric THEN RAISE EXCEPTION 'Manager sale financial RPC mismatch'; END IF;
END $$;
RESET ROLE;
DO $$
BEGIN
 IF (SELECT stock FROM public.products WHERE id=current_setting('stockpilot.qa_product')::uuid) IS DISTINCT FROM 3 THEN
   RAISE EXCEPTION 'Inventory transaction regression'; END IF;
END $$;
ROLLBACK;
