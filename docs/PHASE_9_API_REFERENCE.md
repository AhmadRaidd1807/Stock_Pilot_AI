# Phase 9 API Reference

Prefix /api/v1. Existing Bearer user JWT, profile validation and backend gate apply. Identity/role are derived server-side. All means active Owner/Admin/Staf; manager means Owner/Admin.

| Method/path | Role | Contract |
|---|---|---|
| GET /categories | all | q, active, offset>=0, limit1..100, scoped product count |
| POST /categories | manager | name1..120, description<=1000 |
| PATCH /categories/{uuid} | manager | name, description, is_active; no hard delete |
| GET /categories/product/{uuid}/barcodes | all | exact aliases/kinds, max100 |
| POST /categories/product/{uuid}/barcode | manager | code<=240, remove boolean |
| GET /receiving/lookup | manager | reference=STOCKPILOT:PO:v1:<uuid>, existing PO details |
| POST /receiving/batches | manager | po_id,item_id,request_id UUID; qty strict1..100000; expiry_date; note<=500; optional sell_price |
| POST /receiving/manual | manager | request_id,product_id; positive qty; expiry_date; reason1..240; optional sell_price |
| POST /receiving/stock-out | all | request_id,product_id, optional batch_id, positive qty, required reason; not sale |
| GET /receiving/product/{uuid}/summary | all | nonfinancial batches/expiry, configured warning days |
| POST /purchase-orders/{uuid}/cancel-receiving | Owner | reason1..500, approved ordered/partial PO only |
| POST /pos/checkout | all | request_id, items[{product_id,qty}], expected_total, payment_method, amount_received, payment_reference |
| GET /pos/receipts | all | q code, start/end, payment_method, offset/limit; staff own actor |
| GET /pos/receipts/{uuid} | all | own staff / all manager, immutable snapshot and derived status |
| GET /pos/report | manager | start/end inclusive max90days; payments/categories/receiving |

Existing /me, products/suppliers/batches, prices, PO approval/order/receive, sales/cart, reports, notifications, agent and push endpoints remain. Product create accepts omitted/null SKU; batch create omitted/null batch_code. Product list accepts active and expiration_status=expired/expiring_30/safe/unbatched. List expiry filter is explicitly30days; detailed summary uses configured days. New operational fields do not expose buy_price.

Checkout example:

```json
{"request_id":"00000000-0000-4000-a000-000000000099","items":[{"product_id":"00000000-0000-4000-a000-000000000011","qty":2}],"expected_total":"25000.00","payment_method":"cash","amount_received":"30000.00","payment_reference":""}
```

201 returns {"id":"<receipt UUID>"}; fetch receipt for snapshot. Methods cash/qris/transfer/debit/other, manually verified by cashier. Cash must cover total. No unit_price/actor/discount/automatic-paid flag accepted. Server prices, eligible FEFO stock and expected total checked. Money bounded14digits/2decimals, positive strict integer quantities, max30 unique products and30 allocations.

Retry same actor/payload with same request UUID after ambiguous timeout. Different actor/payload is conflict; do not invent new key before resolving status. Original name/price/store/total snapshots survive edits. Current status may be posted/partially_voided/voided/unknown through canonical sale state.

401 session invalid;403 role/gate/RLS;404 unavailable reference;409 state/stock/price/replay/collision;422 invalid input;502 schema/RPC mismatch;503 unavailable/missing gate. Raw database details, secrets/tokens/subscriptions never form diagnostics.
