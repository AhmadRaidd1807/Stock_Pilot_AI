# Phase 9 Database Migration

Status: files prepared, NOT applied. SQL grammar/schema compatibility not yet validated by PostgreSQL. No shared database/gate/Vault/scheduler/secret changes.

| Order | File | Purpose |
|---|---|---|
| 023 | categories_identifiers | normalized categories/FK backfill, sequences/reservations, audit |
| 024 | receiving_integration | receipt fingerprint, atomic wrapper, price audit, PO event |
| 025 | pos_checkout | active products, immutable receipt, checkout/price guards/status |
| 026 | product_identifiers | collision preflight, exact aliases and manager mapping |
| 027 | manual_stock_in | private receipt fingerprint and atomic stock-in |
| 028 | operational_reports | manager payment/category/receiving RPC |
| 029 | operational_product_state | operational projection and nonfinancial batch summary |
| 030 | cancel_remaining_receiving | Owner cancellation/late receipt guards/outstanding view |

Use reviewed baseline through022 on isolated Supabase-compatible PostgreSQL. Review actual deployed migration history, existing external backend-gate definitions, function ownership/signatures, auth_role/is_manager active-account behavior, receive_po_item, sale_cart, inventory_transaction, sale_receipt_lines and automation_notify. No migration is applied by tests automatically.

Preflight category normalization and SKU/QR cross-product collisions.026 stops on ambiguity; do not silently merge records or renumber old IDs. Existing duplicate batch codes remain but future reuse is blocked by reservation table. Check grants before/after; no cost grants for staff, RLS/gate disable or GRANT ALL workaround.

Each file has transaction and schema reload. They are versioned migrations, not arbitrary rerunnable scripts; track successful application. A failed migration should roll back its own transaction; stop and review before continuing. Apply023..030 in order only with authorization, first disposable, then staging. New frontend/backend projections require all migrations; do not deploy new code against old schema.

Configuration: existing SUPABASE_BACKEND_GATE_SECRET remains server-only from team's approved secret and existing x-stockpilot-backend contract. Do not invent/rotate it. PHASE9_IDENTIFIER_ALIASES_ENABLED=false until026 and lookup/RLS tests pass. STORE_NAME optional public receipt snapshot, default StockPilot AI. No new frontend secret.

Back up and establish restore plan before authorized staging changes. Stop workers/cron during disposable fixtures; never use copied active push registrations. Run prepared transaction/concurrency/RLS suite, then real gate and browser acceptance. After real transactions, do not drop receipts/reservations or bypass strengthened sale_cart guards as rollback. Use reviewed forward fix or coordinated restore. Shared DB migration/release approval remains with team.
