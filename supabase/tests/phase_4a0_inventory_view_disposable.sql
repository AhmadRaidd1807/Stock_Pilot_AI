-- DISPOSABLE DATABASE ONLY: creates auth users and product fixtures, then ROLLBACK.
-- Never run on shared Supabase. Requires migrations 001-013 and privileged session.
-- Explicit opt-in: SET stockpilot.disposable_test='I_UNDERSTAND_DISPOSABLE_ONLY';
BEGIN;
DO $$
DECLARE owner_id uuid:=gen_random_uuid(); admin_id uuid:=gen_random_uuid(); staff_id uuid:=gen_random_uuid();
BEGIN
 IF current_setting('stockpilot.disposable_test',true) IS DISTINCT FROM 'I_UNDERSTAND_DISPOSABLE_ONLY' THEN
  RAISE EXCEPTION 'Disposable-only explicit opt-in required'; END IF;
 INSERT INTO auth.users(id,email,raw_user_meta_data) VALUES
  (owner_id,owner_id::text||'@example.invalid','{}'::jsonb),
  (admin_id,admin_id::text||'@example.invalid','{}'::jsonb),
  (staff_id,staff_id::text||'@example.invalid','{}'::jsonb);
 UPDATE public.profiles SET role='owner' WHERE id=owner_id;
 UPDATE public.profiles SET role='admin' WHERE id=admin_id;
 PERFORM set_config('stockpilot.qa_owner',owner_id::text,true);
 PERFORM set_config('stockpilot.qa_admin',admin_id::text,true);
 PERFORM set_config('stockpilot.qa_staff',staff_id::text,true);
 PERFORM set_config('stockpilot.qa_sku',gen_random_uuid()::text,true);
END $$;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_owner'),'role','authenticated')::text,true);
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_owner'),true);
DO $$
DECLARE pid uuid; result_stock int; result_status text; cost numeric;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'owner' THEN RAISE EXCEPTION 'Owner fixture invalid'; END IF;
 INSERT INTO public.products(sku,name,unit,buy_price,min_stock)
 VALUES(current_setting('stockpilot.qa_sku'),'Inventory QA','pcs',12.50,2)
 RETURNING id,stock INTO pid,result_stock;
 PERFORM set_config('stockpilot.qa_product',pid::text,true);
 SELECT stock_status INTO result_status FROM public.inventory_products_operational WHERE id=pid;
 IF result_stock<>0 OR result_status IS DISTINCT FROM 'habis' THEN RAISE EXCEPTION 'Create/read response mismatch'; END IF;
 SELECT buy_price INTO cost FROM public.manager_product_financials(p_product_id=>pid);
 IF cost IS DISTINCT FROM 12.50::numeric THEN RAISE EXCEPTION 'Manager financial RPC mismatch'; END IF;
END $$;
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_admin'),'role','authenticated')::text,true);
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_admin'),true);
DO $$
DECLARE updated text; pid uuid:=current_setting('stockpilot.qa_product')::uuid;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'admin' THEN RAISE EXCEPTION 'Admin fixture invalid'; END IF;
 UPDATE public.products SET name='Inventory updated',buy_price=20 WHERE id=pid RETURNING name INTO updated;
 IF updated IS DISTINCT FROM 'Inventory updated' OR NOT EXISTS
  (SELECT 1 FROM public.inventory_products_operational WHERE id=pid AND stock_status='habis') THEN
  RAISE EXCEPTION 'Admin update/operational read mismatch'; END IF;
END $$;
SELECT set_config('request.jwt.claims',json_build_object('sub',current_setting('stockpilot.qa_staff'),'role','authenticated')::text,true);
SELECT set_config('request.jwt.claim.sub',current_setting('stockpilot.qa_staff'),true);
DO $$
DECLARE affected int; blocked boolean:=false; pid uuid:=current_setting('stockpilot.qa_product')::uuid;
BEGIN
 IF public.auth_role()::text IS DISTINCT FROM 'staf' THEN RAISE EXCEPTION 'Staff fixture invalid'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.inventory_products_operational WHERE id=pid AND name='Inventory updated') THEN
  RAISE EXCEPTION 'Staff operational read failed'; END IF;
 BEGIN UPDATE public.products SET name='forbidden' WHERE id=pid; GET DIAGNOSTICS affected=ROW_COUNT;
  IF affected<>0 THEN RAISE EXCEPTION 'Staff updated product'; END IF;
 EXCEPTION WHEN insufficient_privilege THEN NULL; END;
 BEGIN PERFORM buy_price FROM public.products WHERE id=pid; EXCEPTION WHEN insufficient_privilege THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Staff direct financial read allowed'; END IF;
 blocked:=false;
 BEGIN PERFORM public.manager_product_financials(p_product_id=>pid); EXCEPTION WHEN insufficient_privilege THEN blocked:=true; END;
 IF NOT blocked THEN RAISE EXCEPTION 'Staff manager RPC allowed'; END IF;
END $$;
RESET ROLE;
ROLLBACK;
