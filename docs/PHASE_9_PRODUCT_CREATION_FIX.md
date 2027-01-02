# Phase 9 Product Creation Bug Fix

Workspace D:/stockpilot-frontend, branch revan. Changes extend the existing uncommitted Phase9 work. User reports migrations023..030 applied and34 public tables RLS-enabled; this task did not independently query or modify the main database. No applied migration file is changed by this fix. No new migration or environment variable is required.

## Root cause from actual source

1. Operations.tsx used the generic input branch for SKU, with required=true. The earlier optional backend/schema/generator support did not remove browser validation. SKU/QR were also still editable and forwarded by PATCH.
2. Category selection used a separate text input plus native select, stored category names rather than selection IDs, and /categories searched only name. Search errors/loading/keyboard state were not a complete combobox flow.
3. Supplier was present in the generic fields configuration, but its picker fetched only a search page and displayed raw UUID for selected rows outside that page. Product table overrides omitted supplier and detail suppressed *_id fields. The source does not prove that every deployed build entirely lacked the form field; the new explicit form resolves visibility and hydration together.
4. Generic product form also exposed selling-price editing, conflicting with the requested Stock-In workflow.

## Files changed for this fix

| File | Change |
|---|---|
| src/pages/Operations.tsx | dedicated product fields and payload, supplier column/detail (including scan-opened detail), generated SKU success message, no product-form price-write request |
| src/components/ProductFields.tsx | responsive product layout, readonly automatic SKU/current stock, actual category/supplier choices, RBAC buy price, Stock-In explanation |
| src/components/SearchCombobox.tsx | debounced authenticated search, abort stale request, selected-ID hydration, loading/error/retry/empty states, keyboard and ARIA |
| src/lib/productForm.ts | payload whitelist, immutable edit IDs omitted, exact price string, minimum validation, shared label/keyboard helpers |
| backend/operations.py | create SKU=null for023 generator, category ID resolution, inactive restriction, immutable SKU/QR PATCH protection, batched supplier labels |
| backend/categories.py | case-insensitive name/code search and authenticated GET /categories/{uuid} for existing selection |
| backend/test_product_creation_fix.py |11 mocked API regression cases |
| tests/product-form.test.mjs |6 helper/component-state simulation cases |
| docs/PHASE_9_PRODUCT_CREATION_FIX.md | scope, evidence, verification and acceptance |

## Persistence and security

Frontend submits a selected category_id UUID, never free search text. Backend resolves that ID with the existing user-JWT/gate/RLS client, checks active status, and submits the canonical category name. Applied migration023 already derives and saves category_id from this name. This avoids changing existing grants or migrations. Legacy registered names still work; old uncategorized products can be edited without invented category. An unchanged inactive category can be retained; assigning an inactive category to a different/new product is rejected. A concurrent category rename can fail safely and require refresh rather than store an invalid association.

New product SKU always comes from023 nextval sequence and existing SKU uniqueness constraint; no browser count/sequence generator exists. Legacy clients may still send SKU, but create ignores it and invokes DB generation. Old records are not renumbered. PATCH rejects changed SKU/qr_code, and identical values are removed from the write. Permanent typed UUID QR is unchanged. This is API enforcement, not a newly applied DB immutability trigger.

Supplier search uses existing /suppliers API; selected supplier is hydrated by existing detail endpoint, optional null supplier is supported, and product GET/list batch-enrich supplier names/codes using the same JWT/RLS client. Actual schema has no supplier code field; code is displayed if returned by a compatible existing API/view, without inventing codes or requiring a schema change. supplier_id remains the existing FK consumed by PO/AI.

No service-role browser access, direct Supabase business calls, new credentials, gate/RLS/RBAC weakening or destructive main-database test. Owner/Admin create/edit; Staf reads permitted fields and remains denied writes. Buy price retains existing manager financial RPC. Initial stock stays DB default0; product form no longer writes selling price, which stays in Stock-In. Input search text is never an unregistered saved category.

## Verification

- Targeted backend:11 PASS; targeted frontend:6 PASS.
- Final full regression: backend220 PASS, frontend54 PASS, production build PASS, git diff --check PASS.
- Backend transports/profile dependencies are mocked; frontend uses TypeScript/component-state simulation, not a physical browser/device.
- Backend suite runs with backend/.venv and AGENT_LLM_ANSWERS=false to isolate existing optional AI provider behavior. It includes PO, AI Agent, auth/gate, account, financial and Web Push regressions. Existing negative-fixture diagnostic FAIL text is intentional; final unittest OK is the result.
- Production build retains existing large-chunk warning.
- Actual concurrent PostgreSQL SKU uniqueness is NOT run against main. Existing023 sequence/unique constraint reviewed; disposable concurrency harness remains available but blocked without local DSN. No live save/persistence or main-database PASS is claimed.

Reproduce from project root:

```powershell
$env:AGENT_LLM_ANSWERS='false'
$modules=Get-ChildItem backend/test_*.py | ForEach-Object { 'backend.'+$_.BaseName }
backend/.venv/Scripts/python.exe -m unittest $modules
node --experimental-strip-types --test tests/*.test.mjs tests/*.test.ts
npm run build
git diff --check
```

## Manual acceptance after authorized matching code deployment

1. Owner/Admin: Persediaan -> Tambah. Verify SKU readonly with Dihasilkan otomatis oleh sistem, stock0, visible category/supplier. No selling-price input; buy price per role.
2. Search category by mixed-case name and CAT code. Check loading, empty query and network-error/retry states. Arrow Up/Down/Home/End/Enter select; Escape closes options without closing modal; Tab exits. Free text alone cannot create a category.
3. Choose active category and optional supplier by name (code shown only if available), save with no SKU entry. Verify returned generated SKU, persisted category_id/supplier_id, table/detail labels, stock0. Existing supplied/manual SKU must not override generator.
4. Edit product after reopening/searching other pages. Category and supplier remain selected by ID. Change supplier, save/reopen; clear supplier and verify legacy null supported. Retain old inactive category but cannot assign it to new/different product. Edit an old uncategorized product without assigning a fictitious category.
5. Compare SKU, legacy qr_code and typed UUID product QR before/after name/category/supplier edit. Tampered PATCH changing SKU/QR must reject. Existing printed QR still resolves same product.
6. Staff: list/detail permitted, no buy-price exposure or product-write permissions. Owner/Admin write allowed; gate and direct-browser REST denial retained.
7. On disposable database only, run prepared concurrent SKU test; confirm distinct SKU values. Do not perform stress/destructive tests on main.
8. Existing PO/AI supplier flow: build/preview draft for selected supplier; mismatched/changed supplier still follows existing PO refresh/review safeguards. No automatic PO approval or stock mutation from product form.
9. Desktop/mobile light/dark mode: form scroll, popup placement, keyboard/screen-reader labels and no overflow. Repeat scanner/push smoke checks; no physical Android PASS claimed by automated tests.

No commit, push, merge, deploy or main-database write was performed. Deployment of matching backend/frontend and non-destructive manual acceptance remains under operator control.
