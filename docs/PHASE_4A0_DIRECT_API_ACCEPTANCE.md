# Phase 4A.0 — Direct API security acceptance

## Status

User-reported: 010, 011, 012, 013 deployed and database postflight PASS. Manual functional acceptance reported by user: inventory 30/30, transactions/sales 25/25, dashboard/reporting 27/27, AI 14/14, procurement 19/19; total 115/115. These are not independent direct API security results.

User-reported earlier Direct API run: 80 PASS, 0 FAIL, 36 BLOCKED. The corrected runner has NOT been run against the database in this session; its accounting and coverage differ, so do not compare totals directly. Concurrency, forced rollback and isolated PostgreSQL/PostgREST integration remain BLOCKED. Do not infer authorization from mock tests or the reported functional checks.

## Run on Windows

Start the project's current FastAPI backend locally in a separate terminal, then:

```powershell
cd D:\stockpilot-frontend
.\backend\.venv\Scripts\python.exe .\supabase\tests\phase_4a0_acceptance_runner.py
```

The runner reads only public Supabase URL and anon/publishable key names plus `VITE_API_URL` from local config/environment. It ignores service-role key names; a service key is rejected. Missing public config is requested locally. For safety, Supabase must be HTTPS on a `*.supabase.co` project and FastAPI must be localhost; HTTP redirects are not followed. A custom Supabase domain or remote FastAPI needs a reviewed code/configuration change, not a credential-sharing workaround. Passwords are entered with getpass; access tokens stay in the process and are not printed or written. Login normally creates Supabase Auth sessions; there are no business-data writes. Do not paste credentials into chat or redirect output to a shared log.

Enter Owner, Admin and Staf email/password locally. Each session must return a matching profile role. The runner independently discovers existing products by default SKU: `QA-013-ADM` for product, sales and movement, and `QA-P3-001` for batch. Related fixture rows must have the selected product_id. If either product or related fixture is missing, enter an existing QA UUID when prompted; an alternate product must have a SKU beginning `QA-`. No fixture is created. For each protected resource, explicitly enter the ID of an existing approved QA fixture: purchase_orders, purchase_order_items, po_receipts, agent_runs (UUID), and audit_logs (bigint). Obtain them from the application or an approved read-only SQL query. No arbitrary business record is silently selected. Both Owner and Admin must see the same restricted fixture before an empty Staf/anon response is accepted as an RLS denial.

The runner uses the apikey header for both key types. With a legacy anon JWT it also sends that token as Bearer; with an `sb_publishable_` key it does not send the key as Bearer. If needed, it prompts privately for a separate legacy anon JWT and locally checks the claim is anon without a user subject; local decoding is not signature verification. A server-side RPC permission-denied probe is required before anonymous cases run, using the documented Supabase key-to-role mapping; an API root response is diagnostic only. A 401 invalid key/JWT and network failure remain BLOCKED. If the RPC is unavailable, policy/gateway error mappings differ, or stronger proof of effective database role is required, investigate with an authorized read-only role check; do not infer identity solely from the probe.

Only GET requests, Auth login, and the read-only `manager_product_financials`, `manager_sales_financials`, `inventory_summary` RPCs (HTTP POST) are used. Confirm their deployed definitions are the reviewed 010/011 read-only versions before running. The program uses no service role and performs no business writes, migration, grant change, or disposable SQL. Read-only requests may access production data; only status and safe error codes are printed, never response data.

## Results

Each line gives test name, role, expected result, actual HTTP status and safe error code, followed by a per-role permission matrix, fixed prerequisite/security-assertion counts, and total PASS/FAIL/BLOCKED. Every planned check is counted individually even when a prerequisite is missing. PASS requires the asserted behavior and any positive fixture controls. FAIL means an observed response violates the expectation. BLOCKED means missing fixtures, invalid/expired session, service failure or unverified control; it is not a security pass. For anonymous PostgREST, HTTP 401 is a permission denial only with code 42501 and separately accepted anonymous context; invalid/expired JWT responses remain BLOCKED. The explicit unauthenticated FastAPI test expects HTTP 401.

Expected policy: Owner/Admin can use manager financial RPCs and read protected resources; Staf cannot read historical financial columns or manager-only resources; anon cannot read protected resources. All roles must be denied direct financial column reads. Staff dashboard value/revenue must be null; managers receive financial metrics. FastAPI detail endpoints use the same role expectations. Error responses are never printed; the runner checks for financial field names in structured error responses but cannot prove absence of every possible value in arbitrary free text. Review additional nested relationships, computed fields, agent/audit payloads and unusual error paths separately.

If a test is BLOCKED, provide approved existing fixtures and valid sessions or investigate the reported HTTP/code, then rerun. If a test FAILS, stop acceptance and investigate without modifying grants or data automatically. Do not treat anonymous table privileges alone as evidence of historical row exposure. Save only sanitized test outcomes if a report is needed; no report file is automatically written.
