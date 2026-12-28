-- DISPOSABLE Supabase/PostgreSQL ONLY. Never run against a shared project.
-- Requires a privileged test connection and migration 001-005. Everything rolls back.
-- Before running explicitly set the session parameter:
-- SET stockpilot.disposable_test = 'I_UNDERSTAND_DISPOSABLE_ONLY';
-- This deliberate guard is not proof that the database is disposable.
BEGIN;
DO $$
DECLARE staff uuid := gen_random_uuid(); owner_id uuid := gen_random_uuid(); admin_id uuid := gen_random_uuid();
        product uuid := gen_random_uuid(); batch uuid := gen_random_uuid(); sale_id uuid := gen_random_uuid();
        movement_id uuid := gen_random_uuid();
BEGIN
  IF current_setting('stockpilot.disposable_test', true) IS DISTINCT FROM 'I_UNDERSTAND_DISPOSABLE_ONLY' THEN
    RAISE EXCEPTION 'Refusing: use an isolated disposable database and explicit session opt-in';
  END IF;
  INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
    (staff, staff::text || '@example.invalid', '{"full_name":"Staff QA"}'::jsonb),
    (owner_id, owner_id::text || '@example.invalid', '{"full_name":"Owner QA"}'::jsonb),
    (admin_id, admin_id::text || '@example.invalid', '{"full_name":"Admin QA"}'::jsonb);
  UPDATE public.profiles SET role='owner' WHERE id=owner_id;
  UPDATE public.profiles SET role='admin' WHERE id=admin_id;
  INSERT INTO public.products(id,sku,name) VALUES(product,product::text,'Disposable inventory QA');
  INSERT INTO public.product_batches(id,product_id,batch_code,expiry_date)
    VALUES(batch,product,'QA',current_date+30);
  PERFORM set_config('stockpilot.qa_staff',staff::text,true);
  PERFORM set_config('stockpilot.qa_owner',owner_id::text,true);
  PERFORM set_config('stockpilot.qa_admin',admin_id::text,true);
  PERFORM set_config('stockpilot.qa_product',product::text,true);
  PERFORM set_config('stockpilot.qa_batch',batch::text,true);
  PERFORM set_config('stockpilot.qa_sale',sale_id::text,true);
  PERFORM set_config('stockpilot.qa_movement',movement_id::text,true);
END $$;

-- Simulate removal of direct financial SELECT inside this rolled-back transaction.
-- This does not implement or prescribe the final lockdown migration.
REVOKE SELECT ON public.products, public.sales FROM PUBLIC, anon, authenticated;
REVOKE SELECT (buy_price) ON public.products FROM PUBLIC, anon, authenticated;
REVOKE SELECT (unit_price) ON public.sales FROM PUBLIC, anon, authenticated;
DO $$
BEGIN
  IF has_column_privilege('authenticated','public.products','buy_price','SELECT') OR
     has_column_privilege('authenticated','public.sales','unit_price','SELECT') THEN
    RAISE EXCEPTION 'Inherited grants still permit financial reads; cannot simulate restricted state';
  END IF;
  IF has_function_privilege('anon','public.inventory_transaction(uuid,text,uuid,integer,uuid,text,numeric,date)','EXECUTE') OR
     NOT has_function_privilege('authenticated','public.inventory_transaction(uuid,text,uuid,integer,uuid,text,numeric,date)','EXECUTE') THEN
    RAISE EXCEPTION 'Unexpected effective RPC execute privileges';
  END IF;
END $$;

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', current_setting('stockpilot.qa_staff'), true);
SELECT set_config('request.jwt.claims', json_build_object('sub',current_setting('stockpilot.qa_staff'),'role','authenticated')::text, true);
DO $$
DECLARE p uuid:=current_setting('stockpilot.qa_product')::uuid; b uuid:=current_setting('stockpilot.qa_batch')::uuid;
        sid uuid:=current_setting('stockpilot.qa_sale')::uuid; mid uuid:=current_setting('stockpilot.qa_movement')::uuid;
        result uuid;
BEGIN
  IF public.auth_role() IS DISTINCT FROM 'staf' THEN RAISE EXCEPTION 'Fixture is not staff'; END IF;
  result:=public.inventory_transaction(mid,'in',p,20,b);
  IF result IS DISTINCT FROM mid THEN RAISE EXCEPTION 'Unexpected stock in result'; END IF;
  IF public.inventory_transaction(mid,'in',p,20,b) IS DISTINCT FROM mid THEN RAISE EXCEPTION 'Unexpected replay result'; END IF;
  BEGIN
    PERFORM public.inventory_transaction(mid,'in',p,21,b);
    RAISE EXCEPTION 'Changed request was accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  PERFORM public.inventory_transaction(gen_random_uuid(),'out',p,3,b);
  result:=public.inventory_transaction(sid,'sale',p,5,b,NULL,12.50,current_date);
  IF result IS DISTINCT FROM sid THEN RAISE EXCEPTION 'Unexpected sale result'; END IF;
  IF public.inventory_transaction(sid,'sale',p,5,b,NULL,12.50,current_date) IS DISTINCT FROM sid THEN
    RAISE EXCEPTION 'Unexpected sale replay result'; END IF;
  BEGIN
    PERFORM public.inventory_transaction(sid,'sale',p,5,b,NULL,12.51,current_date);
    RAISE EXCEPTION 'Changed price replay was accepted';
  EXCEPTION WHEN unique_violation THEN NULL; END;
  BEGIN
    PERFORM public.inventory_transaction(gen_random_uuid(),'out',p,99,b);
    RAISE EXCEPTION 'Insufficient stock accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.inventory_transaction(gen_random_uuid(),'out',p,1,gen_random_uuid());
    RAISE EXCEPTION 'Invalid batch accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
  BEGIN
    PERFORM public.inventory_transaction(gen_random_uuid(),'adjustment',p,1,b,'Opname');
    RAISE EXCEPTION 'Staff adjustment accepted';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN
    PERFORM public.inventory_transaction(gen_random_uuid(),'in',p,0,b);
    RAISE EXCEPTION 'Zero quantity accepted';
  EXCEPTION WHEN check_violation THEN NULL; END;
END $$;

SELECT set_config('request.jwt.claim.sub', current_setting('stockpilot.qa_admin'), true);
SELECT set_config('request.jwt.claims', json_build_object('sub',current_setting('stockpilot.qa_admin'),'role','authenticated')::text, true);
DO $$ BEGIN
  IF public.auth_role() IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Fixture is not admin'; END IF;
  PERFORM public.inventory_transaction(gen_random_uuid(),'adjustment',current_setting('stockpilot.qa_product')::uuid,2,current_setting('stockpilot.qa_batch')::uuid,'Opname');
END $$;
SELECT set_config('request.jwt.claim.sub', current_setting('stockpilot.qa_owner'), true);
SELECT set_config('request.jwt.claims', json_build_object('sub',current_setting('stockpilot.qa_owner'),'role','authenticated')::text, true);
DO $$ BEGIN
  IF public.auth_role() IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Fixture is not owner'; END IF;
  PERFORM public.inventory_transaction(gen_random_uuid(),'out',current_setting('stockpilot.qa_product')::uuid,1,current_setting('stockpilot.qa_batch')::uuid);
END $$;
RESET ROLE;
DO $$
DECLARE p uuid:=current_setting('stockpilot.qa_product')::uuid; b uuid:=current_setting('stockpilot.qa_batch')::uuid;
        sid uuid:=current_setting('stockpilot.qa_sale')::uuid;
BEGIN
  IF (SELECT stock FROM public.products WHERE id=p) IS DISTINCT FROM 13 OR
     (SELECT qty FROM public.product_batches WHERE id=b) IS DISTINCT FROM 13 OR
     (SELECT count(*) FROM public.stock_movements WHERE product_id=p) <> 5 OR
     (SELECT count(*) FROM public.sales WHERE product_id=p) <> 1 OR
     (SELECT count(*) FROM public.audit_logs WHERE action='SALE_RECORDED' AND entity=sid::text) <> 1 THEN
    RAISE EXCEPTION 'Unexpected stock, replay, batch, sales, or audit state';
  END IF;
END $$;
ROLLBACK;
