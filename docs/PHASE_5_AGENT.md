# Phase 5 StockPilot AI

Branch revan. Phase 4 regression 43/43 API and 26/26 manual were reported by the user and were not rerun for this change.

## Source audit and runtime

The previous Agent exposed draft creation as a selectable LLM tool and used a separate sales heuristic for reorder quantities. The new Agent retains the compatible provider and run endpoints. Its provider can select registered read tools. Database results and prices remain in the application. The server runs the typed plan and composes results from evidence. If the provider fails or is absent, the deterministic plan still runs.

| Area | Behavior |
| --- | --- |
| Planning | Classify intent, carry owned scope, execute bounded tools, validate evidence and produce reviewable previews. Independent tools continue after a tool failure. |
| Tools | Phase 4 product analytics provides stock, expiry, sales, risk, forecasting eligibility, current valuation and outstanding quantities. Additional tools read recorded revenue, recent stock movements and procurement/observed lead times. |
| Limits | Four registered analysis tools, one planner request plus one transient retry, seven seconds per provider attempt, eleven seconds per data tool and forty seconds per analysis. Maximum evidence is 40 products, 20 movements, 20 preview lines and a 1,000-character instruction. |
| Procurement | Confirmed draft, awaiting order and remaining order quantities stay separate. A held item includes a reason. An operational suggestion fills the minimum-stock gap, subject to MOQ. Users can preview their own quantities. |
| Budget | Decimal costs from the manager RPC. Greedy selection prioritizes zero stock and respects MOQ and the exact budget. Rejected candidates keep their reasons. Selection does not optimize a global budget objective. |
| Roles | Owner/Admin, caller JWT and existing RLS. Staff and anonymous requests are denied. History checks the user and the role recorded on new runs. Follow-up carries analysis scope without inheriting write authorization. |
| History | Existing status values and audit trigger. The steps JSON stores typed plan, evidence and concise results. A dropped terminal update can leave a running record. |
| Action | The provider has no business-write tool. A preview has an explicit confirmation per supplier. The backend revalidates the evidence and SQL enforces a fresh price/stock/MOQ check. Existing Owner approval remains in procurement. |

POST /api/v1/agent/runs starts the analysis. JSON can include items, budget, days, product, supplier_id or an owned follow_up_run_id. GET /api/v1/agent/runs lists history with limit and offset. GET /api/v1/agent/runs/{id} returns the run and related drafts. POST /api/v1/agent/runs/{id}/draft confirms the requested supplier. Its stable action identity is the run UUID scoped to that supplier.

Setting persist=false and use_provider=false produces an ephemeral analysis without history, audit writes or provider requests. Default analysis inserts and updates agent_runs, which can trigger the existing audit log.

## Draft SQL and recovery

Review supabase/drafts/015_agent_draft_confirmation.sql separately. Dependencies are the Agent and procurement schema from 004, 008 and 009 plus existing financial lockdown. This draft is independent of 014. Its RPC verifies manager role and run ownership and validates prices, current stock, MOQ, outstanding PO and budget before writing. It locks the run, serializes the supplier using the legacy lock, and uses existing run/supplier uniqueness. A matching repeated request returns the prior draft. Draft and item inserts share one transaction and the existing PO audit trigger.

STOCKPILOT_AGENT_DRAFT_ENABLED defaults off. Enable it only after reviewing, applying and verifying the required RPC in an approved environment. The preflight and postflight SQL check schema, RLS, function mode and EXECUTE privileges with read-only queries. PostgreSQL concurrency against other write paths, atomic rollback and recovery still require testing. Predictive draft writes remain held until a trusted database validation path is established. Migration 014 and trusted coverage stay disabled.

For recovery, disable the draft flag first. Preserve purchased orders, audits and stable action IDs. If a rollback is approved, remove only the new RPC and reload the PostgREST schema. Retain the nullable action ID column until existing rows and consumers are reviewed. Do not delete purchase orders as part of schema recovery.

## Acceptance

Run supabase/tests/phase5_agent_readonly.py locally with approved Owner, Admin and Staff QA accounts. It requires interactive approval, targets the configured Supabase with a loopback FastAPI URL and uses ephemeral requests with zero provider calls. It reports status only. This runner has not been executed against real accounts.

Check navigation, inventory and expiry scope, a budget hold, quantities near MOQ, stale role switch, history ownership and narrow-screen rendering. With separately authorized QA items and team coordination, verify an explicit confirmation, a changed price or stock condition, existing outstanding orders, replay after losing the response, and the Owner's pending approval and audit trail. Concurrent write and forced rollback tests remain blocked on the shared database.
