> Current data-quality and business-calendar behavior is documented in `PHASE_4A2_DEMAND_COVERAGE.md`. The 4A.1 notes below are historical where they differ: the API now excludes the current Jakarta day and exposes descriptive observed rates.

# Phase 4A — analytics foundation, partial implementation

## Phase 4A.0 acceptance reported by user

Migrations 010–013 deployed and postflight PASS; functional acceptance 115/115 PASS; direct API acceptance 145/145 PASS, consisting of 14 prerequisites and 131 security assertions. These are user-reported results, not independently rerun here. Concurrency, forced rollback and disposable PostgreSQL write integration remain unverified. No claim is made that the system has no vulnerabilities.

## Architecture and API

`analytics_engine.py` contains deterministic calculations; `analytics_policy.py` contains fixed conservative defaults; `analytics.py` performs caller-JWT PostgREST reads, orchestration and response models. Existing Agent formula is intentionally not replaced before Phase 4D. GET endpoints `/api/v1/analytics/products`, `/products/{id}`, `/products/{id}/forecast` and manager-only `/recommendations` are read-only. Products support limit 1–50, offset, q, category, supplier_id, sort name/sku/stock, days 7/14/30/60/90 and forecast horizon 1–90. Recommendations filter the selected product page; has_more refers to the original product page, so a filtered page may be empty with has_more true. API response warnings disclose lack of a consistent database snapshot.

Only operational columns are queried from inventory_products_operational and sales. Product costs come through manager_product_financials, with exact-ID validation and caller JWT. Procurement view is queried only for Owner/Admin; Staff never gets procurement or financial fields. Anon has no authenticated API access. Related sales, suppliers, and outstanding PO reads use exact PostgREST counts and reject more than 2,000 rows; no N+1 query. Each product page has at most 50 items. Pagination count checks can detect count changes but cannot detect all concurrent updates; they are not snapshot isolation. Financial RPC failure fails closed.

## Data quality and formulas

A complete history has not been established by the current schema. API never accepts a client assertion of coverage and therefore returns `coverage_unverified` (or `new_product`) and null demand forecast, cover, reorder, recommendation and risk rather than assuming missing days are zero. Recorded sales totals and sales-day counts are observations, not proof of demand. Historical mean, safety buffer, reorder point, stockout and MOQ calculations exist in the pure engine for use only when a trusted coverage mechanism is added; unit fixtures exercise that path. In that case mean = recorded quantity / covered calendar days; safety = mean x 2 days; reorder point = mean x supplier lead days + safety; target = mean x (lead + 7 review days) + safety; inventory position = physical stock + ordered remaining; recommend ceil(max(0,target-position)) only when position <= reorder point, then enforce supplier MOQ. No order-multiple assumption is made. These are baseline estimates, not calibrated probability or validated forecasting accuracy. Supplier lead time and MOQ are read from the supplier record, not invented. Financial arithmetic uses Decimal and half-up rounding to two decimal places. Incoming has no ETA and is not treated as available for current-stock stockout date.

## Remaining work before Phase 4B

- Establish a trusted per-product coverage/watermark mechanism; do not let a request assert complete history. Backtest before reporting forecast confidence or accuracy.
- Implement validated statistical safety-stock method, expiry/batch analysis, dead stock and overstock with valid coverage; currently unavailable rather than guessed.
- Add financial sales/revenue analytics through manager_sales_financials, received and total ordered PO metrics, stockout-aware ETA logic, historical trend/backtesting, global risk filtering/sorting and aggregate summary. Existing recommendation endpoint is page-scoped and unavailable numerically without coverage.
- Strengthen pagination and transactional consistency strategy; validate PostgREST exact count headers and role behavior on a safe test environment.
- Review indexes/performance, tests for all role/data-quality/large datasets, PostgreSQL and PostgREST integration, concurrency and rollback before deployment or Phase 4B.

## Manual read-only review

After tests, start FastAPI locally. With approved user sessions call GET `/api/v1/analytics/products?days=30&horizon=14&limit=10` for each role. Confirm Staff has no `procurement`, Manager gets estimated current inventory valuation, `data_quality` identifies incomplete coverage, and forecast/recommendation fields are null. Inspect `has_more` and warnings. An unauthenticated request must be rejected. Do not send JWTs or prices into chat. No migration, database writes, automatic deployment, commit or push is required.
