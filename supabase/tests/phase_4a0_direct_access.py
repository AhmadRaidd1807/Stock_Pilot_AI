"""Read-only PostgREST checks; run only against an isolated test project.

Requires STOCKPILOT_ISOLATED_TEST=1, TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY,
and TEST_STAFF_TOKEN. Do not print or share those variables.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request


def request(base, key, token, table, select):
    url = base.rstrip("/") + "/rest/v1/" + table + "?" + urllib.parse.urlencode({"select": select, "limit": "1"})
    req = urllib.request.Request(url, headers={"apikey": key, "Authorization": "Bearer " + token})
    try:
        with urllib.request.urlopen(req, timeout=10) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as exc:
        return exc.code, None


def main():
    if os.environ.get("STOCKPILOT_ISOLATED_TEST") != "1":
        raise SystemExit("Refusing to run without STOCKPILOT_ISOLATED_TEST=1 for an isolated project.")
    base, key, token = (os.environ[name] for name in ("TEST_SUPABASE_URL", "TEST_SUPABASE_ANON_KEY", "TEST_STAFF_TOKEN"))
    failures = []
    for table, secret in (("products", "buy_price"), ("sales", "unit_price")):
        status, _ = request(base, key, token, table, secret)
        if status not in (401, 403):
            failures.append(table + ": explicit restricted select not denied")
        status, rows = request(base, key, token, table, "*")
        if status == 200 and not rows:
            failures.append(table + ": wildcard inconclusive; add an isolated fixture row")
        elif status == 200 and any(secret in row for row in rows):
            failures.append(table + ": wildcard exposed restricted column")
        elif status not in (200, 401, 403):
            failures.append(table + ": wildcard request failed unexpectedly")
        status, rows = request(base, key, token, table, "id")
        if status != 200 or not isinstance(rows, list):
            failures.append(table + ": operational projection unavailable")
    for problem in failures:
        print("FAIL:", problem)
    if failures:
        raise SystemExit(1)
    print("PASS: staff direct projection checks; other role and nested tests remain required.")


if __name__ == "__main__":
    main()
