# Phase 9 progress

Baseline: 18ae65a; workspace D:\stockpilot-frontend. Branch revan confirmed by user after initial main checkout (both pointed to baseline). No remote operations authorized. Latest migration: 022. Shared DB migrations will NOT be applied automatically.

## Initial audit

| Area | Status | Evidence / next action |
|---|---|---|
| Auth/gate/RBAC | COMPLETE / NEEDS LIVE TESTING | backend database_client hook, /me, Auth frontend only |
| Categories | NOT IMPLEMENTED | products.category text, no category table/menu |
| SKU and batch generation | NOT IMPLEMENTED | mandatory manually supplied sku/batch_code |
| PO approval/partial receipts | COMPLETE / NEEDS INTEGRATION | procurement endpoints, receive_po_item RPC, locks/idempotency existing |
| PO receiving QR | NOT IMPLEMENTED | add typed references and scanner integration |
| Product QR/scanner | COMPLETE / NEEDS INTEGRATION | ProductLabel, Scanner, exact lookup; retail alias draft 016 uninstalled |
| POS/cart/receipt | PARTIALLY IMPLEMENTED | SalesCart, sale_cart RPC; caller price accepted, payment header absent |
| Sales integrity | NEEDS REFACTOR | atomic existing cart locks products but relies on client prices and explicit batches |
| Stock movements | COMPLETE / NEEDS INTEGRATION | inventory_transaction RPC, separate non-sale stock-out |
| AI/reports/notification | COMPLETE / NEEDS INTEGRATION | existing agent tools, Phase7 events and Phase8 delivery |

## Current subphase

Source implementation and mock/build verification complete; live database/staging/device acceptance BLOCKED or PENDING.

## Blockers

- Session cannot write .git; user switched branch locally. No commits/push/merge.
- No psql/docker found in PATH: disposable DB transaction/concurrency tests pending.
- Shared schema gate definitions are external; no DB writes or secret rotation.

## Next implementation task

Review/apply023..030 on authorized disposable Supabase, execute prepared transaction/concurrency/RLS fixtures, then staging acceptance. No shared DB action performed.

## Verified checkpoint — 9.1 / 9.2 / 9.4 foundations

- Implemented category API/sidebar/page, active-state management, category counts and searchable product selection.
- Migration 023 backfills category relationship and adds atomic sequence identifiers without rewriting old SKU/batch.
- Added typed PO QR preview/download/print, receiving scanner/manual reference, role-checked receiving API and atomic new-batch wrapper (024).
- Added POS API/UI, exact-cent client calculations, server price/FEFO/payment snapshots and idempotent RPC (025). Original sales storage reused.
- Added identifier registry/alias mapping (026), stable typed product QR lookup and product detail mapping UI. Flag disabled until DB verification.
- Targeted category/receiving/product/procurement tests: 32 executed PASS at first checkpoint (included shared fixture tests).
- Full regression after initial POS/aliases: 207 executed PASS (includes duplicate fixture discovery); production build PASS. New POS-specific tests added next; final counts pending.
- SQL migrations are authored, NOT applied or live verified. Concurrency/rollback claims remain NEEDS TESTING.
- Remaining tasks: manual stock-in, label workspace, operational reporting, integration tests and final requirement review/documents.

## Checkpoint — further integration

- Manual stock-in API and UI added with transactional batch/price wrapper (027).
- Dedicated non-sale Stock-Out reuses inventory_transaction and requires a reason at its endpoint.
- Bulk label workspace added: stable product UUID QR, A4 40/55mm, thermal 58/80mm, bounded copies, browser print/PDF.
- Operational manager report dimensions added (028): canonical active sales by payment/category and PO receiving, without summing receipt snapshots twice.
- Operational product active/category columns and per-product batch summary added (029); no buy-price SELECT grants added.
- Approval history, Notification Center and dashboard link to receiving/PO QR. Existing notification queue/worker/scheduler retained.
- AI evidence already includes ordered_remaining, draft_proposed and approved_unordered and suppresses duplicate recommendations. Existing analytics read canonical sales/movements and current product category text, which is maintained by category rename trigger.
- Prepared SQL transaction fixture. PostgreSQL parser installation failed; psql/docker not found. SQL grammar/application/concurrency remain BLOCKED, not PASS.
- Current subphase: 9.6/9.7 verification and requirement review. Next: finish disposable concurrency/RLS/receiving fixtures, run full regression, record limitations and deployment documents.

## Final source checkpoint

- Migrations023..030 prepared, including Owner cancellation, late-receipt guard and outstanding/AI exclusion; NOT applied.
- Backend209 PASS using backend/.venv and isolated AGENT_LLM_ANSWERS=false; frontend48 PASS; production build PASS; git diff --check PASS. Initial interpreter/local AI option failures documented in PHASE_9_TESTING.md.
- Prepared rollback SQL and concurrent database fixture runner; Python syntax checked. Actual SQL grammar, RLS, rollback/concurrency still BLOCKED without disposable PostgreSQL.
- Nine required Phase9 documents written, recording architecture/files/APIs/security/rollout/acceptance/limits.
- No production/device PASS, commit/push/merge, deployment, shared DB write or secret rotation claimed. Existing gate/auth/SW/Android push retained.
- Follow-up: authorized disposable and staging tests, team migration/gate review, physical scanner/thermal/PWA/push acceptance. Optional batch labels, supplier damage ledger and historical category snapshots not implemented.
