# Phase 9 Staging Deployment

No deployment, commit/push/merge or shared DB changes performed. Source uncommitted on revan for review. Production blocked on real database/staging/device acceptance.

1. Team reviews diff and migrations023..030, actual baseline through022 and external gate definition. Check signatures/owners/grants and identifier collisions without rewriting history. Establish backup/restore and migration tracking.
2. Run prepared disposable PostgreSQL grammar/schema/transaction/RLS/concurrency tests. Use isolated local Supabase with workers/cron stopped and no active real device bindings. Do not proceed on failure.
3. Obtain explicit approval for staging DB changes. Apply023..030 in order; schema reload and permissions verified. Do not deploy new projections/PO fields before migrations.
4. Configure existing Vercel backend Supabase URL/public key and approved SUPABASE_BACKEND_GATE_SECRET server-side only. Preserve approved auth/LLM/push variables. Match existing gate contract, never guess a new secret or put it in VITE/source/browser. No VAPID/Vault/scheduler changes.
5. Optional STORE_NAME public receipt snapshot defaults StockPilot AI. PHASE9_IDENTIFIER_ALIASES_ENABLED stays false until026 and lookup/RLS acceptance; enable explicitly after passing. Phase9 needs no new secret.
6. Through team's authorized Vercel workflow, deploy matching backend/frontend to intended staging project/branchrevan. Existing vercel.json routing retained.
7. Smoke health,/me, categories, products, prices, receiving, checkout/receipt/status and report under real roles. Verify browser business REST denied and no gate secret in devtools/network/source maps.
8. Run PHASE_9_MANUAL_ACCEPTANCE.md, including existing features and physical Android/Windows/iOS/scanner/thermal tests. Record actual deployment commit, migration history and results.
9. Request separate production release authorization after acceptance; build/mock success alone is insufficient.

Missing gate secret requires team's existing approved server config; do not disable require_backend or broaden grants. Missing columns/RPC: verify migration order/schema cache. Collision: stop026 and coordinate data review. Ambiguous checkout: keep same request key and check canonical receipt/history before retry.

Rollback must coordinate code and schema. New code needs all migrations; strengthened sale_cart guards may affect old clients with stale prices. After real receipts exist, do not drop snapshot/reservation tables or bypass guards. Use reviewed forward fixes or authorized coordinated restore. Do not allow fixture dispatch to real devices.

Remaining coordination: migration approval and actual gate review; disposable DB tooling/tests; authenticated staging integration; physical scanning/printing/manual payment and Android push; acceptance of documented online/30allocation/manual-payment/current-category limits. Optional batch labels, historical category snapshots and supplier damage ledger require separate follow-up.
