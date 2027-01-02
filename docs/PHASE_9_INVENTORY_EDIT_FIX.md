# Phase 9 Inventory Edit, Table and Selling Price Fix

Workspace D:/stockpilot-frontend; branch revan. This change extends existing uncommitted work. The user's10 creation acceptance checks already passed. No main database, applied migration, gate, RLS, VAPID, Vault, scheduler, commit/push/merge or deployment change is performed.

## Source evidence and root cause

Edit already existed behind the correct Owner/Admin guard in Operations.tsx. It was the last cell after13+ columns, with no sticky position. Wide unbounded content and full-text pill actions made it easy to miss off-screen. Product detail had no Edit action and rendered arbitrary row properties rather than an explicit product layout. There is no source evidence that valid Owner/Admin authorization itself caused the missing button.

The prior creation fix intentionally removed selling-price input to follow the earlier Stock-In-only instruction. The new additional requirement supersedes that workflow: product form now exposes optional price while Stock-In and PO Receiving remain supported. No new price store or price write API is added.

## Changes

| File | Change |
|---|---|
| src/components/InventoryTable.tsx | product-only compact desktop table, sticky action cells, mobile compact cards with accessible actions and expandable remaining fields |
| src/index.css | scoped inventory table/card rules, opaque sticky-right actions and top header, contained overflow, light/dark variables |
| src/components/ProductDetails.tsx | explicit operational/pricing fields, existing QR text, supplier, manager Edit button |
| src/pages/Operations.tsx | fresh product/price reads before editing/detail, aborted stale requests, role checks, new table/detail integration, PATCH reuse, optional price PUT and price-only retry |
| src/components/ProductFields.tsx | reuse comboboxes/IDs, readonly edit QR/SKU/stock, optional manager price, profit/margin preview |
| src/lib/productForm.ts | exact money validation and margin helpers; price-only save helper, no stock/product/history writes in price update |
| backend/test_inventory_price_edit.py |4 price endpoint/gate/role/validation regression cases |
| tests/product-form.test.mjs, tests/inventory-table.test.mjs | form/price/retry/ID/action/role/component-state regressions |
| tests/inventory-layout-check.mjs | isolated local Chrome rendering fixture and measurable layout assertions; environment currently blocks renderer |

Existing ProductFields/SearchCombobox creation behavior stays intact. Edit hydrates latest GET /products/{id} and GET /product-prices before opening the same fields. Selected category_id and supplier_id go through existing resolvers; form search text is not saved. Edit submits existing PATCH /products/{id}; identity/stock fields remain excluded from payload and backend identity protection remains.

## Selling price behavior

Owner/Admin can set a price during create or edit using existing PUT /product-prices/{id}. Blank price skips PUT: new product stays without price; existing price is retained. Zero is an explicit valid price, distinct from missing. Price is validated before product mutation using exact decimal cents, max14digits/2decimals; string values are sent without Number coercion. Negative/nonfinite/overflow/extra decimal inputs reject. Staf cannot edit; allowed retail selling-price read remains.

Product metadata and price are separate existing API transactions. If product save succeeds but price response fails, UI says product is saved and offers price-only retry to the known product ID. It does not repeat product creation. Missing returned product ID prompts checking list/Edit, not an automatic duplicate insert. Price-only retry upserts the same amount; no stock payload or inventory RPC.

All paths share product_prices: product form, Manual Stock-In, PO Receiving and POS. Empty optional Stock-In price leaves existing price per024/027. Applied024 price audit trigger records SELL_PRICE_CHANGED on real changes with caller context; unchanged retries are not new changes. No duplicate application-side audit is added. This trigger was source-reviewed, not newly applied or live tested.

Existing025 checkout rechecks authoritative current prices and rejects stale expected totals, missing price and insufficient eligible stock. Existing receipt/sales snapshots are not rewritten on price change. Margin displayed is (selling-buying)/selling*100, not markup over cost; selling0 has no defined percentage. Manager-only cost/profit/margin remains hidden for Staf. Stok, SKU and permanent QR cannot be edited directly.

## Verification

- Backend224 PASS: mocked transports/dependencies, including4 new price tests plus existing product/category/supplier/PO/AI/auth/gate/push suites.
- Frontend60 PASS: helper/component-state simulations; role action availability, selected IDs, readonly fields, optional pricing, exact margin and price-only retry covered.
- Production build PASS; existing large-chunk warning remains.
- git diff --check PASS.
- Local Chrome layout fixture attempted but BLOCKED: isolated Chrome GPU/renderer process exits under this execution environment. No desktop/mobile sticky/overflow browser PASS claimed. Prepared fixture asserts action visibility before/after scroll, sticky header, opaque theme background, mobile cards and page containment.
- No real database write/integration, physical mobile, historical receipt mutation or production PASS claimed. Actual audit/transaction behavior remains staging/disposable acceptance.

Reproduce from PowerShell project root:

```powershell
$env:AGENT_LLM_ANSWERS='false'
$modules=Get-ChildItem backend/test_*.py | ForEach-Object { 'backend.'+$_.BaseName }
backend/.venv/Scripts/python.exe -m unittest $modules
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
npm run build
git diff --check
node tests/inventory-layout-check.mjs # requires runnable local headless Chrome
```

## Manual acceptance on authorized matching frontend/backend

1. Owner/Admin: Persediaan right-hand Aksi shows eye (Lihat Detail) and Edit. Scroll horizontally: actions stay at right. Scroll table vertically: header remains. Keyboard focus reaches each action. Staf sees only detail and is denied direct PATCH/price PUT.
2. At desktop/tablet/mobile widths and both themes, verify no whole-page horizontal scroll, names wrap, buttons remain visible, scroll is contained. Mobile cards show Edit beside product identity and expandable remaining information.
3. Open Edit from row and detail. Confirm fresh name, category/supplier selected by ID, buy/sell prices, status and stock. Edit name/category/supplier/minimum; save and reopen. SKU/QR and stock unchanged. Direct tampered identity/stock changes still deny.
4. Detail shows name, SKU, category, supplier, stock/minimum, retail price, manager-only cost/profit/margin, batch count/expiry, actual QR image/download and batch link. QR scan still resolves same product.
5. Create with price blank, then set through Edit. Product lacking price cannot checkout POS. Set explicit0 only if that is desired. Invalid price must fail before product mutation. Clear edit price field: existing price retained.
6. Change only selling price; check product/batch/movement balances unchanged, price audit attributed to caller, all menus read same price. Check historical sale/receipt totals and names unchanged.
7. Existing POS cart with previous price must reject after manager price change; refresh prices and reconfirm. New receipt snapshots current price. Existing void/status/report behavior remains.
8. Stock-In and PO Receiving update price when supplied; blank preserves price. Their stock mutations follow original workflows, separate from a product price edit.
9. Simulate failed price response after product save in safe staging: product exists once, price-only retry resolves same ID. Do not stress/destructively test main database. Repeat existing10 creation checks without regression.

No new environment variable, secret, DB grant or migration is required. Deployment and live visual/database acceptance remain operator-controlled.
