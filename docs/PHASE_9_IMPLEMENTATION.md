# Phase 9 Implementation

| Area | Changed/new files | Result |
|---|---|---|
| API | backend/categories.py, receiving.py, pos.py, main.py | specific authenticated category, stock/receipt, checkout/report routes |
| Integration | backend/operations.py, procurement.py, analytics.py, smart_inventory.py | generated IDs, typed lookup, cancellation, active/expiry fields, retail flag |
| Categories | src/pages/Categories.tsx | search, pagination, counts, manager edit/archive/reactivate |
| Receiving | src/pages/Receiving.tsx, src/components/ManualStockIn.tsx | PO/manual receiving, accepted quantity/expiry/price, retry key |
| POS | src/pages/POS.tsx, src/lib/pos.ts | serialized scans, exact-cent totals, server checkout, history/print |
| Labels | src/pages/Labels.tsx, src/components/ReferenceQR.tsx, BarcodeAliases.tsx | permanent typed QR, bulk bounded print, alias mapping |
| Product UI | src/pages/Operations.tsx, src/components/ProductStockSummary.tsx | category/active/expiry filters, batch summary, dedicated stock-out |
| Navigation | src/App.tsx, src/components/Layout.tsx | category/receiving/POS/labels/stock-out routes |
| Existing screens | Approval.tsx, PurchaseOrders.tsx, Notifications.tsx, Dashboard.tsx | QR/receiving links, Owner cancellation |
| Reports | src/components/OperationalReport.tsx, src/pages/Reports.tsx | manager payment/category/receiving dimensions, JSON export |
| Database | supabase/migrations/023..030 | files prepared, NOT applied |
| Tests | backend/test_phase9.py, tests/pos.test.ts, supabase/tests/phase9_* | mock/helper tests and prepared real DB fixtures |
| Configuration | backend/.env.example | alias rollout flag and public store name, no secret values |

Existing auth, gate, passkey, idle logout, account switching/cleanup, Android push diagnostics/recovery, SW, dispatcher, Vault and scheduler implementation is retained. CORS PUT added for existing price endpoint without changing origins. Safe 403 asks for gate/role/RLS review; generic transaction409 now covers prices/stock and PO state, rather than describing every conflict as PO failure.

Old product IDs/SKU/QR/batch codes are not rewritten. New omitted SKU uses SKU-000001 format; omitted batch uses BCH-YYYYMMDD-000001. Historical collisions are reserved/skipped; sequence gaps normal. New products require active registered category. Rename updates legacy category text without changing SKU. Existing uncategorized data remains until edited.

Product QR: STOCKPILOT:PRODUCT:v1:<uuid>; PO QR: STOCKPILOT:PO:v1:<uuid>. Wrong-context typed payload is rejected. Alias lookup defaults off until026 is verified; existing SKU/QR lookup remains.

Boundaries: accepted quantity only; damaged/rejected goods can be noted, no separate damage ledger, credit note, supplier batch field or refund workflow. Per-product PNG and bulk browser print/PDF provided; batch-specific labels and optional label prices not added. Existing Excel/PDF remains; new dimensions export JSON. No offline checkout, automatic payment settlement, arbitrary discounts or client price override. Existing AI duplicate-PO suppression uses outstanding/draft/awaiting-order evidence. Live DB/device validation still required.

Receiving and manual stock-in also lock editable data after an ambiguous response and retry the same key. Resolve status before navigation/reload; retry context is kept in memory, not persisted across page reload.
