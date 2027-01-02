# Phase 9 Testing

Baseline18ae65a, branchrevan, D:/stockpilot-frontend. Automated results are mocks/helper checks, not production/device acceptance.

| Check | Result | Scope |
|---|---|---|
| Full backend regression | 209 PASS | unittest mocked transports/dependencies,18 Phase9 cases |
| Frontend helper regression | 48 PASS | gate, push registration/recovery/SW, reporting, exact money |
| Production build | PASS | TypeScript + Vite; large-chunk warning remains |
| Disposable Python harness compile | PASS | Python syntax only |
| git diff --check | PASS | whitespace/conflict-marker check, not SQL grammar |
| PostgreSQL transaction/RLS/concurrency | BLOCKED | no disposable DSN/psql/docker; guarded runner refuses execution |
| SQL grammar/migration application | NOT RUN | parser unavailable; manual review is not grammar validation |
| Real staging gate/auth/DB | NOT RUN | shared database untouched |
| Physical Android/Windows/iOS/print | NOT RUN | manual acceptance pending |

Initial system-Python run lacked httpx; rerun uses backend/.venv. One existing AI test failed when local AGENT_LLM_ANSWERS=true; isolated mock run explicitly sets false and passes209. Production AI config unchanged. Some negative fixture tests deliberately print FAIL text while asserting denial; unittest final OK and exit status determine suite result.

Reproduce from PowerShell project root:

```powershell
$env:AGENT_LLM_ANSWERS = 'false' # isolated mock run only
$modules = Get-ChildItem backend/test_*.py | ForEach-Object { 'backend.' + $_.BaseName }
backend/.venv/Scripts/python.exe -m unittest $modules
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
npm run build
git diff --check
backend/.venv/Scripts/python.exe -m py_compile supabase/tests/phase9_database_tests.py
```

Phase9 API cases cover category roles/actor spoof, typed references, strict quantity, receiving RPC/idempotency forwarding, manual stock roles, reason-required stock-out, barcode role, client price/discount/actor rejection, duplicate/invalid cart inputs, payment validation, staff receipt filter, reports, invalid PO states, Owner-only cancellation and receipt snapshot/status. Existing suites cover JWT/inactive profiles, gate origin/leak prevention, accounts, financial boundaries, procurement, AI/automation, Web Push. Exact-cent helper cases cover decimal arithmetic and invalid money/quantity.

Push/SW browser harness simulates VAPID conversion, readiness/lifecycle failure, valid subscription reuse and stale/mismatched recovery. It is not POCO F7 physical validation.

## Prepared PostgreSQL tests: not executed

Create isolated localhost Supabase, baseline plus reviewed023..030. Stop workers/cron; no real active push subscriptions. Install psycopg[binary]. Explicitly set PHASE9_DISPOSABLE_DB=YES and PHASE9_TEST_DSN to that local DSN, then run supabase/tests/phase9_database_tests.py. Never print credentials. Runner applies no migrations and refuses nonlocal/unspecified target.

phase9_transactions_disposable.sql uses rollback-only fixtures for category normalization/archive/rename, IDs, aliases, manual replay, checkout/price spoof/stock rollback/snapshots, PO partial/full/overreceive/cancellation, actor replay and actual authenticated grants/RLS.

Python runner creates committed temporary fixtures for simultaneous SKU allocation, competing checkout, same-key retry and competing PO receipts; checks no oversell/orphan batch and cleans its own IDs. Review cleanup first. SQL grammar, concurrency, deadlocks, rollback and RLS remain unverified until actual execution and must pass before staging promotion.
