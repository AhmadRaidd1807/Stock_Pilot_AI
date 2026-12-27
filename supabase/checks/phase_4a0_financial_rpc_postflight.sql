-- Read-only: inspect after migration. Catalog checks do not prove authorization behavior.
BEGIN TRANSACTION READ ONLY;
WITH expected(signature) AS (VALUES
 ('public.manager_product_financials(uuid,uuid,text,text,integer,integer,uuid[])'),
 ('public.manager_sales_financials(uuid,uuid,date,date,integer,integer,uuid[])')
), resolved AS (SELECT signature,to_regprocedure(signature) AS oid FROM expected)
SELECT r.signature, r.oid IS NOT NULL AS exists,
       pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer,
       p.proconfig AS configuration, pg_get_function_result(p.oid) AS return_type,
       p.provolatile AS volatility,
       CASE WHEN p.oid IS NULL THEN NULL ELSE EXISTS (
          SELECT 1 FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
          WHERE a.grantee=0 AND a.privilege_type='EXECUTE') END AS public_execute,
       CASE WHEN p.oid IS NULL THEN NULL ELSE has_function_privilege('anon',p.oid,'EXECUTE') END AS anon_execute,
       CASE WHEN p.oid IS NULL THEN NULL ELSE has_function_privilege('authenticated',p.oid,'EXECUTE') END AS authenticated_execute
FROM resolved r LEFT JOIN pg_proc p ON p.oid=r.oid;
-- Expected: exists and security_definer true; configuration contains search_path="";
-- PUBLIC and anon execute false; authenticated execute true; volatility s (stable).
-- Owner must be a trusted, non-client-writable role with access to relevant tables.
-- Existing table/column grants remain unchanged; direct financial exposure remains.
COMMIT;
