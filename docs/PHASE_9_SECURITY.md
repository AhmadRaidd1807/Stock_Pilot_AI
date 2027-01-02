# Phase 9 Security Review

Existing Supabase Auth/JWT profile dependency derives identity and role, including inactive-account rejection. User database operations retain JWT/RLS through the centralized gate-enabled client; no service-role conversion. Gate credential stays on configured Supabase origin, server-only, never in VITE/browser/SW/QR/API responses/logs. Direct frontend business REST remains blocked. Source scan found no supabase.from/rpc business calls; /rest/v1 occurrence is existing SDK guard.

No shared DB changes, gate/RLS disable, GRANT ALL workaround, secret/VAPID rotation, Vault/scheduler changes, commit/push/merge or deployment. Existing session/passkey/idle/account switching/push cleanup/diagnostic/recovery implementation retained.

| Surface | Boundary |
|---|---|
| Categories | active read; manager insert/update, column-scoped grants, no hard delete |
| Identifier registry | active read; manager RPC changes, global collision rejection |
| Reservations/manual receipt | RLS, no browser grants |
| POS receipt | explicit SELECT excludes request_payload; own staff/all manager |
| Receipt status | security-definer explicitly checks manager/own actor |
| Checkout | server price, sorted locks, eligible FEFO, actor/payload replay |
| Legacy new sales | current-price trigger/wrapper; internal legacy function revoked |
| Product summary | nonfinancial only, no new staff cost/profit grants |
| Report | manager dependency and RPC check |
| QR | reference only, never authority |

Security-definer functions use empty search_path, qualified application objects, bounded inputs and identity/role checks. Internal trigger/helper execute revoked from public/anon/authenticated. Exposed RPCs grant authenticated execute but enforce role inside and remain under external PostgREST gate. Source review is not proof of real deployed privilege behavior.

Print output uses textContent for names/references. Barcode aliases preserve zero prefixes and reject control/reserved typed-prefix input. Print counts bounded. Audit/notification paths use existing infrastructure; no new logging of sensitive subscriptions or tokens. Error403 directs gate/role/RLS review rather than broad grants.

Mocks validate HTTP/gate/auth/push boundaries, not actual PostgreSQL privileges, external gate definition, locks, production JWT or physical device behavior. Prepared disposable tests must confirm RLS, rollback, price/stock races, grants and function ownership on real schema. Existing shared-store role model remains; no new multi-tenant isolation claimed. Before staging, coordinate actual gate contract/secret, deployed schema, inactive role helpers and all denial cases. No production security PASS claimed.
