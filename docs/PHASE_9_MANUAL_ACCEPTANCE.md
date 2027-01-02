# Phase 9 Manual Acceptance

All items PENDING on authorized staging after database tests. Record role/browser/version/device/request ID/results without JWT/gate/subscription values.

## Auth and regression

- Owner/Admin/Staf login, refresh, restore, passkey, switching; invalid/expired token and disabled/banned account denied.
- Logout and15-minute idle logout clear account/push binding; second account cannot read earlier staff receipt, AI metadata or device binding.
- Dashboard, suppliers, inventory, sales/cart, approval, reports/exports, AI, automation, audit, notifications and accounts retain permissions.
- Staff cannot change category/price/PO receipt/alias or see manager financial report. Only Owner cancels remaining receipt.

## Categories/products/QR

- Category create, case/space duplicate denial, search/pages/count; rename leaves SKU intact. Archive prevents new selection, existing products remain readable; reactivate works.
- Omit new SKU/batch code; generated IDs unique, old codes unchanged. Require registered active category. Exercise concurrency suite.
- Active/expiry filters and summary match actual batches; staff sees no cost. Product QR survives name/category/price edit.
- Wrong-context PO/product/batch QR denied; zero-prefix codes preserved, unknown/colliding alias safe.
- Download PNG and bulk A4 labels40/55mm; thermal58/80mm; scan physical print and PDF. Check margins, copies and readability.

## Receiving/stock

- Draft -> Owner approve -> manager mark ordered -> typed QR resolves correct PO. Draft/rejected/full/canceled/wrong reference cannot receive.
- Partial receipt with expiry/optional sell price: batch, movement, supplier/PO link, price audit and remaining exact. Full receipt closes only when complete.
- Lost-response exact-key retry creates one batch/movement/receipt; altered payload/actor same-key denied. Overreceive/expired/invalid item leaves no orphan or partial price.
- Owner cancels ordered/partial remainder: received stock stays, late receipts blocked, AI/outstanding exclude remainder, audit/notification exists; alternate endpoint cannot reopen.
- Manual stock-in manager-only, accepted quantity/expiry/source reason and confirmation. Rejected/damaged goods noted but not added.
- Non-sale stock-out needs reason; stock/batch validation correct, no payment/revenue created.

## POS

- Name/SKU/category search, manual/rapid HID/USB/camera; repeated scan increments reliably even while price loads. Scan/clear/cancel leaves stock unchanged.
- Invalid zero/fractional/negative/oversize qty rejected. Admin changes price during cart -> stale total rejects, refresh and reconfirm. Tampered price/actor/discount denied.
- Missing price/inactive/expired/insufficient stock fails atomically. FEFO allocation correct; competing checkouts cannot oversell. >30 allocations fails before writes.
- Cash exact/under/overpay and decimal cents/change; QRIS/transfer/debit/other are manually confirmed, no gateway-paid claim.
- Timeout after commit locks cart, same-key retry resolves once; different actor/payload replay denied.
- Original receipt prices/names/store/totals survive edits. History/date/method/pages and staff ownership correct. Void/partial status derives from sales and report excludes voided revenue without altering original snapshot.
- Print/save PDF58/80mm on real printer. Compare payment/category totals to canonical active sales; no receipt-header double count. Receiving report date follows Jakarta boundaries.

## Devices/push

- POCO F7 Chrome Android: capture exact version; HTTPS, permission, ready SW, diagnostic stages, subscription reuse/recovery and real notification delivery.
- Windows Chrome/Edge and installed iOS PWA: notification preference/account isolation/logout cleanup. No valid subscription auto-unsubscribed.
- Camera close/switch/navigation/unmount releases stream; denied/unsupported falls back to manual. No scanner result applies after account switch.
- Scheduler/dispatcher behavior remains; no fixture notification sent to real users. Record failures with secrets redacted before approval.
