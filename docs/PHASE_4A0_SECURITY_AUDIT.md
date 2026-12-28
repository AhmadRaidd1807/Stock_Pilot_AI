# Phase 4A.0 security audit — incomplete

Reported: authenticated can SELECT products.buy_price and sales.unit_price; their SELECT policies allow authenticated rows. Staff shares role authenticated, therefore can request those columns directly. Anon has column privileges but reported RLS does not grant anon row reads; anonymous exposure is not proven. Security-invoker views do not mask financial columns.

Dependency map: frontend -> FastAPI -> caller JWT -> PostgREST inventory_products/sales; dashboard -> security-invoker inventory_summary -> products.buy_price and sales.unit_price; AI manager tools -> products, sales, po_outstanding and procurement RPC; procurement -> role-checked RPCs and PO views. A client JWT bypasses FastAPI. Existing dashboard and views would break if base column grants were simply revoked.

Policy assumption: Owner/Admin may see procurement cost and sales prices; Staff may see operational stock and submit a sale price but should not read historical sales prices or purchase costs. Financial grant changes must be designed for all dependencies and tested with real role JWTs on isolated database.
