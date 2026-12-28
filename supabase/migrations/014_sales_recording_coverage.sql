-- DRAFT ONLY. DO NOT DEPLOY: requires source/security, isolation and concurrency review.
-- Assumes exactly one shared sales-recording scope; verify against live workflows.
BEGIN;
SET LOCAL search_path='';
DO $$ BEGIN
 IF current_user <> 'postgres' THEN RAISE EXCEPTION 'Draft requires postgres owner'; END IF;
 IF pg_catalog.to_regclass('public.sales_recording_coverage_events_id_seq') IS NOT NULL THEN
  RAISE EXCEPTION 'Coverage sequence name already exists'; END IF;
END $$;
CREATE TABLE public.sales_recording_coverage (
 business_date date PRIMARY KEY,
 status text NOT NULL DEFAULT 'unverified' CHECK(status IN ('unverified','confirmed','invalidated','revoked')),
 revision bigint NOT NULL DEFAULT 0 CHECK(revision>=0),
 sales_revision bigint NOT NULL DEFAULT 0 CHECK(sales_revision>=0),
 CHECK(revision>=sales_revision),
 CHECK((status='unverified' AND revision=sales_revision) OR (status<>'unverified' AND revision>sales_revision))
);
CREATE TABLE public.sales_recording_coverage_events (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 business_date date NOT NULL REFERENCES public.sales_recording_coverage(business_date),
 revision bigint NOT NULL CHECK(revision>0),
 event_type text NOT NULL CHECK(event_type IN ('confirmed','reconfirmed','invalidated','revoked')),
 sales_revision bigint NOT NULL CHECK(sales_revision>=0),
 reconciled_count bigint CHECK(reconciled_count>=0),
 reconciled_quantity bigint CHECK(reconciled_quantity>=0),
 CHECK((event_type='invalidated' AND reconciled_count IS NULL AND reconciled_quantity IS NULL)
    OR (event_type<>'invalidated' AND reconciled_count IS NOT NULL AND reconciled_quantity IS NOT NULL)),
 actor uuid REFERENCES public.profiles(id),
 happened_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
 note text CHECK(note IS NULL OR char_length(note) BETWEEN 1 AND 500),
 UNIQUE(business_date,revision)
);
REVOKE ALL ON SEQUENCE public.sales_recording_coverage_events_id_seq FROM PUBLIC,anon,authenticated;
ALTER TABLE public.sales_recording_coverage ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales_recording_coverage_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY coverage_read ON public.sales_recording_coverage FOR SELECT TO authenticated
 USING (auth.uid() IS NOT NULL AND public.auth_role()::text IN ('owner','admin','staf'));
CREATE POLICY coverage_events_read ON public.sales_recording_coverage_events FOR SELECT TO authenticated
 USING (auth.uid() IS NOT NULL AND public.is_manager() IS TRUE);
REVOKE ALL ON public.sales_recording_coverage,public.sales_recording_coverage_events FROM PUBLIC,anon,authenticated;
GRANT SELECT (business_date,status,revision,sales_revision) ON public.sales_recording_coverage TO authenticated;
-- History is exposed through a manager-only function, not a direct table grant.

-- Single global transaction lock; fixed namespace separate from inventory request UUID.
-- BEFORE STATEMENT obtains it before row locks on direct sales DML. inventory_transaction
-- already holds its product lock: review all multi-product write paths before deployment.
CREATE FUNCTION public.coverage_lock_sales_statement() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'Coverage requires READ COMMITTED' USING ERRCODE='25001'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(214022491,14001) THEN
  RAISE EXCEPTION 'Coverage busy; transaction not applied' USING ERRCODE='55P03'; END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER coverage_sales_statement_lock BEFORE INSERT OR UPDATE OR DELETE ON public.sales
FOR EACH STATEMENT EXECUTE FUNCTION public.coverage_lock_sales_statement();

CREATE FUNCTION public.coverage_invalidate_sales_row() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE d date; previous_status text; new_revision bigint; new_sales_revision bigint; new_status text;
BEGIN
 IF TG_OP='UPDATE' AND NEW IS NOT DISTINCT FROM OLD THEN RETURN NEW; END IF;
 FOR d IN SELECT DISTINCT x FROM pg_catalog.unnest(ARRAY[
   CASE WHEN TG_OP IN ('UPDATE','DELETE') THEN OLD.sold_on END,
   CASE WHEN TG_OP IN ('UPDATE','INSERT') THEN NEW.sold_on END]) AS u(x)
   WHERE x IS NOT NULL ORDER BY x LOOP
  INSERT INTO public.sales_recording_coverage(business_date) VALUES(d) ON CONFLICT DO NOTHING;
  SELECT status INTO previous_status FROM public.sales_recording_coverage WHERE business_date=d FOR UPDATE;
  UPDATE public.sales_recording_coverage SET sales_revision=sales_revision+1,revision=revision+1,
    status=CASE WHEN status='confirmed' THEN 'invalidated' ELSE status END
   WHERE business_date=d RETURNING revision,status,sales_revision INTO new_revision,new_status,new_sales_revision;
  IF previous_status='confirmed' THEN
   INSERT INTO public.sales_recording_coverage_events(business_date,revision,event_type,sales_revision,actor,note)
    VALUES(d,new_revision,'invalidated',new_sales_revision,auth.uid(),'Sales record changed');
   INSERT INTO public.audit_logs(actor_id,action,entity,description)
    VALUES(auth.uid(),'SALES_COVERAGE_INVALIDATED',d::text,'Sales record changed');
  END IF;
 END LOOP;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF; RETURN NEW;
END $$;
CREATE TRIGGER coverage_sales_invalidate AFTER INSERT OR UPDATE OR DELETE ON public.sales
FOR EACH ROW EXECUTE FUNCTION public.coverage_invalidate_sales_row();
CREATE FUNCTION public.coverage_block_sales_truncate() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
BEGIN RAISE EXCEPTION 'Sales TRUNCATE requires reviewed coverage maintenance' USING ERRCODE='42501'; END $$;
CREATE TRIGGER coverage_sales_no_truncate BEFORE TRUNCATE ON public.sales
FOR EACH STATEMENT EXECUTE FUNCTION public.coverage_block_sales_truncate();
REVOKE ALL ON FUNCTION public.coverage_lock_sales_statement(),public.coverage_invalidate_sales_row(),public.coverage_block_sales_truncate() FROM PUBLIC,anon,authenticated;

CREATE FUNCTION public.sales_coverage_change(p_day date,p_action text,p_expected_revision bigint,
 p_expected_sales_revision bigint,p_expected_count bigint,p_expected_quantity bigint,p_ack boolean,p_note text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path='' AS $$
DECLARE old_status text; current_revision bigint; current_sales_revision bigint; actual_count bigint; actual_quantity bigint; new_status text; event_name text;
BEGIN
 IF auth.uid() IS NULL OR public.is_manager() IS NOT TRUE THEN RAISE EXCEPTION 'Manager required' USING ERRCODE='42501'; END IF;
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN RAISE EXCEPTION 'READ COMMITTED required' USING ERRCODE='25001'; END IF;
 IF p_day IS NULL OR p_day >= (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date OR
    p_day < (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date - 365 OR
    p_action IS NULL OR p_action NOT IN ('confirm','revoke') OR p_expected_revision IS NULL OR
    p_expected_revision<0 OR p_expected_sales_revision IS NULL OR p_expected_sales_revision<0 OR
    p_expected_count IS NULL OR p_expected_count<0 OR p_expected_count>2000 OR
    p_expected_quantity IS NULL OR p_expected_quantity<0 OR
    p_ack IS DISTINCT FROM true OR p_note IS NULL OR char_length(pg_catalog.btrim(p_note)) NOT BETWEEN 1 AND 500 THEN
  RAISE EXCEPTION 'Invalid coverage request' USING ERRCODE='22023'; END IF;
 IF NOT pg_catalog.pg_try_advisory_xact_lock(214022491,14001) THEN
  RAISE EXCEPTION 'Coverage busy; transaction not applied' USING ERRCODE='55P03'; END IF;
 INSERT INTO public.sales_recording_coverage(business_date) VALUES(p_day) ON CONFLICT DO NOTHING;
 SELECT status,revision,sales_revision INTO old_status,current_revision,current_sales_revision
  FROM public.sales_recording_coverage WHERE business_date=p_day FOR UPDATE;
 IF current_revision<>p_expected_revision OR current_sales_revision<>p_expected_sales_revision THEN
  RAISE EXCEPTION 'Coverage revision changed' USING ERRCODE='40001'; END IF;
 SELECT pg_catalog.count(*),COALESCE(pg_catalog.sum(s.qty),0) INTO actual_count,actual_quantity FROM public.sales s WHERE s.sold_on=p_day;
 IF actual_count<>p_expected_count OR actual_quantity<>p_expected_quantity THEN
  RAISE EXCEPTION 'Reconciliation evidence changed' USING ERRCODE='40001'; END IF;
 IF p_action='confirm' AND old_status='confirmed' OR p_action='revoke' AND old_status<>'confirmed' THEN
  RAISE EXCEPTION 'Invalid coverage transition' USING ERRCODE='22023'; END IF;
 new_status=CASE p_action WHEN 'confirm' THEN 'confirmed' ELSE 'revoked' END;
 event_name=CASE WHEN p_action='revoke' THEN 'revoked' WHEN old_status IN ('invalidated','revoked') THEN 'reconfirmed' ELSE 'confirmed' END;
 UPDATE public.sales_recording_coverage SET status=new_status,revision=revision+1 WHERE business_date=p_day RETURNING revision INTO current_revision;
 INSERT INTO public.sales_recording_coverage_events(business_date,revision,event_type,sales_revision,reconciled_count,reconciled_quantity,actor,note)
  VALUES(p_day,current_revision,event_name,current_sales_revision,actual_count,actual_quantity,auth.uid(),pg_catalog.btrim(p_note));
 INSERT INTO public.audit_logs(actor_id,action,entity,description)
  VALUES(auth.uid(),'SALES_COVERAGE_'||pg_catalog.upper(event_name),p_day::text,'Sales recording coverage changed');
 RETURN pg_catalog.jsonb_build_object('business_date',p_day,'status',new_status,'revision',current_revision,'sales_revision',current_sales_revision);
END $$;
REVOKE ALL ON FUNCTION public.sales_coverage_change(date,text,bigint,bigint,bigint,bigint,boolean,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_coverage_change(date,text,bigint,bigint,bigint,bigint,boolean,text) TO authenticated;

-- STABLE invoker function: coverage rows and operational sales aggregates share one
-- PostgreSQL statement snapshot, caller permissions and RLS. No sales prices returned.
CREATE FUNCTION public.sales_coverage_snapshot(p_ids uuid[],p_start date,p_end date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb;
BEGIN
 IF auth.uid() IS NULL OR public.auth_role()::text NOT IN ('owner','admin','staf') OR public.auth_role() IS NULL THEN
  RAISE EXCEPTION 'Authenticated profile required' USING ERRCODE='42501'; END IF;
 IF p_ids IS NULL OR cardinality(p_ids) NOT BETWEEN 1 AND 50 OR array_position(p_ids,NULL) IS NOT NULL OR
    (SELECT count(DISTINCT v) FROM pg_catalog.unnest(p_ids) AS u(v)) <> cardinality(p_ids) OR
    p_start IS NULL OR p_end IS NULL OR p_start>p_end OR p_end-p_start>89 OR
    p_end >= (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date THEN
  RAISE EXCEPTION 'Invalid snapshot request' USING ERRCODE='22023'; END IF;
 -- Global confirmation is meaningful only while invoker sees all sales rows.
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid='public.sales'::regclass AND c.relrowsecurity)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.sales'::regclass
       AND NOT p.polpermissive AND p.polcmd IN ('r','*'))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.sales'::regclass
       AND p.polpermissive AND p.polcmd IN ('r','*')
       AND (0::oid=ANY(p.polroles) OR 'authenticated'::regrole::oid=ANY(p.polroles))
       AND pg_catalog.regexp_replace(pg_catalog.pg_get_expr(p.polqual,p.polrelid),'[()[:space:]]','','g')='true') THEN
  RAISE EXCEPTION 'Sales visibility scope requires review' USING ERRCODE='42501'; END IF;
 SELECT pg_catalog.jsonb_build_object(
  'scope','single_store_all_channels','start',p_start,'end',p_end,
  'products',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',p.id,'created_at',p.created_at) ORDER BY p.id)
      FROM public.products p WHERE p.id=ANY(p_ids)),'[]'::jsonb),
  'coverage',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('date',c.business_date,'status',c.status,'revision',c.revision,'sales_revision',c.sales_revision) ORDER BY c.business_date)
      FROM public.sales_recording_coverage c WHERE c.business_date BETWEEN p_start AND p_end),'[]'::jsonb),
  'sales',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('product_id',x.product_id,'sold_on',x.sold_on,'qty',x.qty) ORDER BY x.product_id,x.sold_on)
      FROM (SELECT s.product_id,s.sold_on,pg_catalog.sum(s.qty) AS qty FROM public.sales s
            WHERE s.product_id=ANY(p_ids) AND s.sold_on BETWEEN p_start AND p_end GROUP BY s.product_id,s.sold_on) x),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sales_coverage_snapshot(uuid[],date,date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_coverage_snapshot(uuid[],date,date) TO authenticated;
-- Manager reconciliation: entire bounded operational day plus revisions from
-- one statement snapshot; no financial columns or secret-bearing response.
CREATE FUNCTION public.sales_coverage_reconciliation(p_day date)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path='' AS $$
DECLARE result jsonb; n bigint;
BEGIN
 IF auth.uid() IS NULL OR public.is_manager() IS NOT TRUE THEN RAISE EXCEPTION 'Manager required' USING ERRCODE='42501'; END IF;
 IF p_day IS NULL OR p_day >= (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date OR
    p_day < (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date - 365 THEN
  RAISE EXCEPTION 'Invalid reconciliation day' USING ERRCODE='22023'; END IF;
 -- Reuse the same sales visibility guard as the analytics snapshot.
 IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_class c WHERE c.oid='public.sales'::regclass AND c.relrowsecurity)
    OR EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.sales'::regclass AND NOT p.polpermissive AND p.polcmd IN ('r','*'))
    OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_policy p WHERE p.polrelid='public.sales'::regclass AND p.polpermissive AND p.polcmd IN ('r','*')
       AND (0::oid=ANY(p.polroles) OR 'authenticated'::regrole::oid=ANY(p.polroles))
       AND pg_catalog.regexp_replace(pg_catalog.pg_get_expr(p.polqual,p.polrelid),'[()[:space:]]','','g')='true') THEN
  RAISE EXCEPTION 'Sales visibility scope requires review' USING ERRCODE='42501'; END IF;
 SELECT pg_catalog.count(*) INTO n FROM public.sales s WHERE s.sold_on=p_day;
 IF n>2000 THEN RAISE EXCEPTION 'Reconciliation day exceeds supported size' USING ERRCODE='54000'; END IF;
 SELECT pg_catalog.jsonb_build_object('business_date',p_day,'scope','single_store_all_channels',
  'revision',COALESCE((SELECT c.revision FROM public.sales_recording_coverage c WHERE c.business_date=p_day),0),
  'sales_revision',COALESCE((SELECT c.sales_revision FROM public.sales_recording_coverage c WHERE c.business_date=p_day),0),
  'status',COALESCE((SELECT c.status FROM public.sales_recording_coverage c WHERE c.business_date=p_day),'unverified'),
  'recorded_count',n,'recorded_quantity',COALESCE((SELECT pg_catalog.sum(s.qty) FROM public.sales s WHERE s.sold_on=p_day),0),
  'sales',COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('id',s.id,'product_id',s.product_id,
     'qty',s.qty,'sold_on',s.sold_on,'batch_id',s.batch_id,'created_at',s.created_at) ORDER BY s.id)
     FROM public.sales s WHERE s.sold_on=p_day),'[]'::jsonb)) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.sales_coverage_reconciliation(date) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_coverage_reconciliation(date) TO authenticated;
CREATE FUNCTION public.sales_coverage_history(p_day date,p_limit integer DEFAULT 100,p_offset integer DEFAULT 0)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL OR public.is_manager() IS NOT TRUE THEN RAISE EXCEPTION 'Manager required' USING ERRCODE='42501'; END IF;
 IF p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100 OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 OR
    p_day IS NULL OR p_day > (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date OR
    p_day < (pg_catalog.now() AT TIME ZONE 'Asia/Jakarta')::date - 365 THEN
  RAISE EXCEPTION 'Invalid coverage date' USING ERRCODE='22023'; END IF;
 RETURN COALESCE((SELECT pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object('revision',e.revision,'event_type',e.event_type,
  'actor',e.actor,'happened_at',e.happened_at,'note',e.note,
  'sales_revision',e.sales_revision,'reconciled_count',e.reconciled_count,'reconciled_quantity',e.reconciled_quantity) ORDER BY e.revision)
  FROM (SELECT revision,event_type,sales_revision,reconciled_count,reconciled_quantity,actor,happened_at,note FROM public.sales_recording_coverage_events WHERE business_date=p_day ORDER BY revision DESC LIMIT p_limit OFFSET p_offset) e),'[]'::jsonb);
END $$;
REVOKE ALL ON FUNCTION public.sales_coverage_history(date,integer,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.sales_coverage_history(date,integer,integer) TO authenticated;
DO $$ BEGIN
 IF pg_catalog.has_sequence_privilege('authenticated','public.sales_recording_coverage_events_id_seq','USAGE') OR
    pg_catalog.has_sequence_privilege('anon','public.sales_recording_coverage_events_id_seq','USAGE') OR
    pg_catalog.has_sequence_privilege('authenticated','public.sales_recording_coverage_events_id_seq','UPDATE') OR
    pg_catalog.has_sequence_privilege('authenticated','public.sales_recording_coverage_events_id_seq','SELECT') OR
    pg_catalog.has_sequence_privilege('anon','public.sales_recording_coverage_events_id_seq','UPDATE') OR
    pg_catalog.has_sequence_privilege('anon','public.sales_recording_coverage_events_id_seq','SELECT') OR
    NOT pg_catalog.has_column_privilege('authenticated','public.sales_recording_coverage','business_date','SELECT') OR
    NOT pg_catalog.has_column_privilege('authenticated','public.sales_recording_coverage','status','SELECT') OR
    NOT pg_catalog.has_column_privilege('authenticated','public.sales_recording_coverage','revision','SELECT') OR
    NOT pg_catalog.has_column_privilege('authenticated','public.sales_recording_coverage','sales_revision','SELECT') OR
    pg_catalog.has_function_privilege('authenticated','public.coverage_lock_sales_statement()','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.coverage_lock_sales_statement()','EXECUTE') OR
    pg_catalog.has_function_privilege('authenticated','public.coverage_invalidate_sales_row()','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.coverage_invalidate_sales_row()','EXECUTE') OR
    pg_catalog.has_function_privilege('authenticated','public.coverage_block_sales_truncate()','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.coverage_block_sales_truncate()','EXECUTE') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage','SELECT') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage','INSERT') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage','UPDATE') OR
    pg_catalog.has_any_column_privilege('authenticated','public.sales_recording_coverage','UPDATE') OR
    pg_catalog.has_any_column_privilege('authenticated','public.sales_recording_coverage','INSERT') OR
    pg_catalog.has_table_privilege('authenticated','public.sales_recording_coverage','DELETE') OR
    pg_catalog.has_table_privilege('authenticated','public.sales_recording_coverage','TRUNCATE') OR
    pg_catalog.has_table_privilege('anon','public.sales_recording_coverage','DELETE') OR
    pg_catalog.has_table_privilege('anon','public.sales_recording_coverage','TRUNCATE') OR
    pg_catalog.has_any_column_privilege('authenticated','public.sales_recording_coverage_events','INSERT') OR
    pg_catalog.has_any_column_privilege('authenticated','public.sales_recording_coverage_events','UPDATE') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage_events','INSERT') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage_events','UPDATE') OR
    pg_catalog.has_table_privilege('authenticated','public.sales_recording_coverage_events','DELETE') OR
    pg_catalog.has_table_privilege('authenticated','public.sales_recording_coverage_events','TRUNCATE') OR
    pg_catalog.has_table_privilege('anon','public.sales_recording_coverage_events','DELETE') OR
    pg_catalog.has_table_privilege('anon','public.sales_recording_coverage_events','TRUNCATE') OR
    pg_catalog.has_any_column_privilege('authenticated','public.sales_recording_coverage_events','SELECT') OR
    pg_catalog.has_any_column_privilege('anon','public.sales_recording_coverage_events','SELECT') OR
    pg_catalog.has_column_privilege('authenticated','public.products','buy_price','SELECT') OR
    pg_catalog.has_column_privilege('anon','public.sales','unit_price','SELECT') OR
    pg_catalog.has_column_privilege('authenticated','public.sales','unit_price','SELECT') OR
    pg_catalog.has_column_privilege('anon','public.products','buy_price','SELECT') OR
    pg_catalog.has_column_privilege('authenticated','public.inventory_products','buy_price','SELECT') OR
    pg_catalog.has_column_privilege('anon','public.inventory_products','buy_price','SELECT') OR
    pg_catalog.has_function_privilege('anon','public.sales_coverage_reconciliation(date)','EXECUTE') OR
    NOT pg_catalog.has_function_privilege('authenticated','public.sales_coverage_reconciliation(date)','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.sales_coverage_change(date,text,bigint,bigint,bigint,bigint,boolean,text)','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.sales_coverage_snapshot(uuid[],date,date)','EXECUTE') OR
    pg_catalog.has_function_privilege('anon','public.sales_coverage_history(date,integer,integer)','EXECUTE') OR
    NOT pg_catalog.has_function_privilege('authenticated','public.sales_coverage_snapshot(uuid[],date,date)','EXECUTE') OR
    NOT pg_catalog.has_function_privilege('authenticated','public.sales_coverage_change(date,text,bigint,bigint,bigint,bigint,boolean,text)','EXECUTE') OR
    NOT pg_catalog.has_function_privilege('authenticated','public.sales_coverage_history(date,integer,integer)','EXECUTE') THEN
  RAISE EXCEPTION 'Unexpected effective privilege'; END IF;
END $$;
DO $$
DECLARE item record; fn_oid oid;
BEGIN
 FOR item IN SELECT * FROM (VALUES
  ('public.sales_coverage_change(date,text,bigint,bigint,bigint,bigint,boolean,text)',true,'v'),
  ('public.sales_coverage_snapshot(uuid[],date,date)',false,'s'),
  ('public.sales_coverage_reconciliation(date)',false,'s'),
  ('public.sales_coverage_history(date,integer,integer)',true,'s'),
  ('public.coverage_lock_sales_statement()',true,'v'),
  ('public.coverage_invalidate_sales_row()',true,'v'),
  ('public.coverage_block_sales_truncate()',true,'v')
 ) AS funcs(signature,definer,volatility) LOOP
  fn_oid=pg_catalog.to_regprocedure(item.signature);
  IF fn_oid IS NULL OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_proc p WHERE p.oid=fn_oid
    AND pg_catalog.pg_get_userbyid(p.proowner)='postgres' AND p.prosecdef=item.definer
    AND p.provolatile::text=item.volatility AND p.proconfig @> ARRAY['search_path=""']) THEN
   RAISE EXCEPTION 'Unexpected coverage function metadata: %',item.signature;
  END IF;
 END LOOP;
END $$;
NOTIFY pgrst,'reload schema';
COMMIT;
