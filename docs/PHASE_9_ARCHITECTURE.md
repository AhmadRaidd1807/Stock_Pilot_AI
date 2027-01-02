# Phase 9 Architecture

Baseline18ae65a, branch revan. Source implementation; live database acceptance pending.

Supabase Auth still handles login, refresh, passkey, logout and restoration. Existing accountRequest sends user JWT to FastAPI. Existing current_profile validates identity/active status and derives role. Database calls use the centralized Supabase client, configured-origin gate hook and caller JWT/RLS context. No browser database proxy or service-role conversion is added.

| Domain | Canonical data | Extension |
|---|---|---|
| Inventory | products, batches, stock_movements | categories, identifiers, active/expiry state |
| Procurement | purchase_orders/items/po_receipts | typed PO reference, atomic new-batch wrapper, remainder cancellation |
| Sales | sales, sale_receipt_lines | server-priced checkout and immutable pos_receipts snapshot |
| Analytics | existing sales/movements/po_outstanding | payment/category/receiving dimensions, canceled-remainder exclusion |
| Notifications | existing queue/workers | status events using existing automation_notify |

receive_po_batch locks request and PO, checks actor/payload replay, creates batch, invokes existing receive_po_item, writes optional price and fingerprint in one transaction. manual_stock_in locks request/product and wraps new batch, inventory_transaction, optional price and receipt. Failure must roll back all writes; real DB validation pending.

pos_checkout locks request and products in order, reads/locks current prices, allocates eligible FEFO batches, checks expected total, invokes existing sale_cart and stores payment/item snapshot. Caller never supplies authoritative unit price or actor. New-sale guards also protect legacy paths. Receipt totals are not added to sales totals in reports. Void status derives from active canonical sales; original receipt remains unchanged.

Owner cancellation closes only unreceived remainder. Received stock remains; receipt-insert guard blocks subsequent mutation and po_outstanding excludes canceled quantities.

Sequences may have gaps on rollback. Historical SKU/QR/batch IDs remain. Typed UUID QR identifies objects without granting access. Optional exact barcode aliases preserve leading zeros and reject ambiguity.

UI reuses layout/auth/scanner. Product scan adds quantity to cart; only confirmed checkout moves stock. Existing scanner decode lock/stream cleanup remains. Ambiguous checkout keeps cart locked and retries same key.

Limits: online only; manual payment recording, no gateway; max30 products and30 allocation rows per cart, rejected safely above limit. POS category selector loads max100; catalog/category pages remain searchable. Reports use current category names, not historical category snapshots. Existing shared-store RBAC remains, no new organization tenancy claim; staff receipts are actor-scoped.

Receiving and manual stock-in also lock editable data after an ambiguous response and retry the same key. Resolve status before navigation/reload; retry context is kept in memory, not persisted across page reload.
