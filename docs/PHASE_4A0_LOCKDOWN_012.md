# Phase 4A.0 — migration 012 review and deployment

**Status: draft, NOT VALIDATED, NOT DEPLOYED.** The SQL file has not been executed on PostgreSQL in this session. User reports migrations 010 and 011 exist; the current workspace matches their expected signatures, but verify the target independently.

## Latest user-reported read-only preflight

- PASS (reported): authenticated and anon have no effective INSERT, UPDATE, DELETE or TRUNCATE on profiles, and no CREATE on public schema. This does not prove indirect profile mutation is impossible.
- PASS (reported): `record_staff_creation(uuid,uuid)` is owned by postgres and is not executable by authenticated or anon.
- PASS (reported): no additional direct role memberships for authenticated or anon in the query performed. Effective privilege assertions remain necessary, including PUBLIC grants and any other privilege paths.
- PASS (reported, limited to the query scope): no Realtime publications for the sensitive tables checked. This is not an independent review of other tables or indirect access paths.
- NOT TESTED: live callable definer bodies and their indirect call chains, computed relationships, audit/agent payloads, exact pre-012 ACL snapshot, direct role behavior, or product write compatibility in PostgreSQL/PostgREST. Do not repeat the completed checks solely to reconfirm these reported observations; investigate the remaining paths.

These observations were provided by the user and were not independently re-queried in this session. 010 and 011 are reported deployed and 012 remains a draft.

## Scope and preconditions

Migration 012 removes table-level SELECT and explicit SELECT on every classified column from PUBLIC, anon and authenticated for products, sales and inventory_products. It grants authenticated SELECT only on the explicitly enumerated operational columns. It does not grant table SELECT, change the security-invoker views, change RLS, change business data or modify product write grants. Existing manager financial RPCs are still required. Effective inherited financial grants, unexpected columns, missing operational privileges, unsafe effective product stock/id/created_at write grants, direct profiles write grants, missing expected functions or unexpected role/view configuration abort the transaction. It does not revoke privileges from inherited roles; an assertion failure requires manual privilege-source analysis, not blind revocation.

`po_lines` and `po_history` are SECURITY INVOKER: their execution uses caller grants and manager RLS, not their owner privileges. They need the authorized PO item/receipt privileges and operational product fields. `po_outstanding` remains security_invoker and depends on PO tables and receipts. Other definer functions need trusted ownership and underlying access. The migration checks function configuration and SELECT owner privileges, but cannot prove function body behavior, all indirect role-escalation paths or PostgREST view behavior. Review all callable SECURITY DEFINER definitions and test with real roles before declaring security PASS.

## Before deployment

1. Take and verify a backup. Coordinate a maintenance window; ensure the backend with operational projections and manager RPC compatibility is ready.
2. Run `supabase/checks/phase_4a0_lockdown_preflight.sql` read-only on the target. Privately save complete relation, column, PUBLIC and role-specific ACLs, role-membership chains, policies, view/function definitions, owners, grantors and execute privileges. Review reachable definer functions for indirect profile/role modification, including dynamic and indirect paths. Do not send credentials or complete sensitive definitions into chat.
3. Confirm direct profile INSERT/UPDATE/DELETE/TRUNCATE are unavailable to client roles, role helpers and owners are trusted, public schema is not client-writable, manager RPC signatures match, 010/011 are installed, and no accidental overload exists. Review RLS for PO items, PO, receipts, agent runs and profiles, including additional permissive policies.
4. Apply 012 only on an isolated disposable PostgreSQL/Supabase environment first. Run `supabase/tests/phase_4a0_lockdown_disposable.sql` with its explicit opt-in and fixture transaction, plus existing inventory, dashboard and procurement disposable tests; never run fixture/revocation tests on the shared project. Exercise direct PostgREST with valid Owner, Admin, Staff and anon JWTs via `phase_4a0_lockdown_roles_readonly.py`; a 401 due to invalid JWT is NOT a security PASS.
5. Verify operational view SELECT, filter/sort, nested relations, product INSERT/PATCH and return=representation, sales recording, dashboard, AI tools, PO draft/approval/order/receipt/outstanding, RLS, inherited grants and role escalation. Resolve any failures; mock tests are not evidence of PostgreSQL compatibility.

## Manual target rollout after review and staging validation

Have an authorized database owner run the **entire** reviewed 012 file as a single SQL Editor submission. Do not execute sections independently. It has BEGIN/COMMIT and assertions; a raised error must be treated as failure and the transaction rolled back. Confirm backend and PostgREST schema cache are compatible; SQL emits transactional schema reload notification. Run `supabase/checks/phase_4a0_lockdown_postflight.sql` and verify authenticated/anon financial column SELECT=false, table SELECT=false and authenticated operational SELECT=true. Verify legacy decide_po remains unavailable. Then use approved valid test accounts for the read-only role checks and perform approved functional checks. Catalog results alone do not validate security.

## Recovery

If 012 fails before COMMIT, verify transaction rollback and investigate exact grant source. If it commits but compatibility fails, pause affected access and use the saved **pre-012 exact ACL**, policies, owner and role-membership snapshot to prepare a reviewed corrective transaction restoring the specific table/column grants and grantors needed; compare effective access before re-enabling users. Restoring old grants may re-open Staff financial access. Coordinate compatible backend rollback as necessary and do not grant blanket SELECT merely to restore service. Do not rerun migrations 001–011 or change business data as a recovery shortcut.

## Remaining blockers

No psql, Docker or Supabase CLI is available here; 012 SQL syntax and execution, nested view behavior, effective grants, live role tests, product writes, atomicity, concurrency and rollback remain BLOCKED / NOT TESTED. Anon select grants alone do not prove historical anonymous row exposure. No migration is authorized to run automatically; no commit or push occurred.

## Local verification in this session

- Backend: first run failed before most tests because inherited SOCKS proxy settings required unavailable `socksio`. Repeated with HTTP(S)/ALL proxy environment variables removed only from the test process: 57 unit/mock/static tests PASS after the final review corrections (including three new tests).
- Frontend build PASS with bundle-size warning. Git diff checks PASS with LF/CRLF warnings; newly untracked SQL was separately scanned for trailing whitespace.
- Python read-only role script syntax compilation PASS. PostgreSQL migration, direct role behavior, integration, concurrency and rollback BLOCKED / NOT TESTED.


## Final review corrections

The draft now clears all explicit column SELECT grants to PUBLIC, anon and authenticated before granting the operational allowlist back to authenticated. Assertions reject effective anonymous SELECT on every known column, including inherited privileges; unexpected memberships are not modified. Existing product writes and RLS are untouched. Direct role checks require positive owner/admin fixtures for both procurement and agent history and inspect dashboard contracts. A PostgREST 401 is accepted as anonymous permission denial only with PostgreSQL code 42501 and a separately accepted anonymous API root; invalid JWT errors remain inconclusive.

Read-only preflight/postflight now inventory Realtime publications, defaults, computed relationship functions, audit/agent policies and relevant triggers. Publication membership alone does not establish leakage; review publication column lists, RLS and Realtime authorization in the actual deployed configuration. The latest user-reported result found no sensitive-table Realtime publications in the scope checked; other indirect paths remain unverified. Review all reachable definer call chains, profile mutation and audit/agent payloads before deployment; catalog checks and empty staff responses alone are insufficient. Explicit operational view filtering, sorting, nested relationships, INSERT/PATCH and `return=representation` need disposable PostgreSQL and PostgREST testing. Source review is not proof.

Recovery: use `supabase/checks/phase_4a0_lockdown_recovery_template.sql` only after collecting and privately saving the exact pre-migration table and column ACLs including grantor and grant option, plus the post-migration snapshot. It is deliberately not executable recovery SQL. Restoring the original grants may restore financial exposure.
