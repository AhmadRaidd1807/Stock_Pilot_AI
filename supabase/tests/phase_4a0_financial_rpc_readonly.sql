-- Isolated database only. Run with psql variable: -v owner_id=<fixture-owner-uuid>
-- Run after 010 in a disposable database, with a DB login allowed to SET ROLE authenticated.
-- This script creates no data. A read-only transaction rejects data-writing statements.
BEGIN TRANSACTION READ ONLY;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'owner_id', true);
SELECT set_config('request.jwt.claims', json_build_object('sub', :'owner_id', 'role', 'authenticated')::text, true);
SELECT * FROM public.manager_product_financials(p_limit => 1);
SELECT * FROM public.manager_sales_financials(p_limit => 1);
ROLLBACK;
-- Success demonstrates these owner calls can execute in a read-only transaction.
-- This does not verify all roles, filters, side channels, or prove all execution paths.
