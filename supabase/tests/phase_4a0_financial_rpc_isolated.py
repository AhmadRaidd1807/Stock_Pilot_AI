"""Read-only RPC behavior checks for an isolated Supabase project only.

Set STOCKPILOT_ISOLATED_TEST=1, TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY,
TEST_OWNER_TOKEN, TEST_ADMIN_TOKEN, TEST_STAFF_TOKEN, TEST_PRODUCT_ID and
TEST_SALE_ID to isolated fixtures. Never print or share credentials.
This test does not apply migrations, create fixtures or modify records.
"""
import json
import os
import urllib.error
import urllib.request


def post(base, key, token, rpc, payload):
    req = urllib.request.Request(base.rstrip('/') + '/rest/v1/rpc/' + rpc,
        data=json.dumps(payload).encode(), method='POST',
        headers={'apikey': key, 'Authorization': 'Bearer ' + token,
                 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        return error.code, None


def main():
    if os.environ.get('STOCKPILOT_ISOLATED_TEST') != '1':
        raise SystemExit('Refusing: isolated project confirmation required.')
    required = ('TEST_SUPABASE_URL','TEST_SUPABASE_ANON_KEY','TEST_OWNER_TOKEN',
                'TEST_ADMIN_TOKEN','TEST_STAFF_TOKEN','TEST_PRODUCT_ID','TEST_SALE_ID')
    missing = [key for key in required if not os.environ.get(key)]
    if missing:
        raise SystemExit('Missing required environment variable names: ' + ', '.join(missing))
    base, key = os.environ['TEST_SUPABASE_URL'], os.environ['TEST_SUPABASE_ANON_KEY']
    fixtures = [('manager_product_financials', {'p_product_id': os.environ['TEST_PRODUCT_ID']}, {'product_id','buy_price'}, 'product_id', os.environ['TEST_PRODUCT_ID']),
                ('manager_sales_financials', {'p_sale_id': os.environ['TEST_SALE_ID']}, {'sale_id','product_id','sold_on','unit_price'}, 'sale_id', os.environ['TEST_SALE_ID'])]
    failures = []
    for rpc, args, allowed, idfield, fixture_id in fixtures:
        snapshots = []
        for role in ('OWNER', 'ADMIN'):
            token = os.environ['TEST_' + role + '_TOKEN']
            status, data = post(base, key, token, rpc, args)
            if status != 200 or not isinstance(data, list) or len(data) != 1:
                failures.append(rpc + ': ' + role + ' fixture read failed')
            elif set(data[0]) != allowed or data[0].get(idfield) != fixture_id:
                failures.append(rpc + ': invalid response contract')
            else:
                snapshots.append(data)
            batch_status, batch_data = post(base, key, token, rpc, {'p_ids': [fixture_id], 'p_limit': 1})
            if batch_status != 200 or not isinstance(batch_data, list) or len(batch_data) != 1 or batch_data[0].get(idfield) != fixture_id:
                failures.append(rpc + ': ' + role + ' batch fixture read failed')
            for invalid in ({'p_limit': 0}, {'p_limit': 101}, {'p_offset': -1}, {'p_limit': None}, {'p_ids': []}, {'p_ids': [None]}, {'p_ids': [fixture_id] * 101}):
                invalid_status, _ = post(base, key, token, rpc, invalid)
                if invalid_status not in (400, 422):
                    failures.append(rpc + ': invalid pagination not rejected for ' + role)
        for role, token in (('STAFF', os.environ['TEST_STAFF_TOKEN']), ('ANON', key)):
            status, _ = post(base, key, token, rpc, args)
            if status not in (401, 403):
                failures.append(rpc + ': ' + role + ' was not denied')
        status, after = post(base, key, os.environ['TEST_OWNER_TOKEN'], rpc, args)
        if snapshots and (status != 200 or after != snapshots[0]):
            failures.append(rpc + ': fixture changed during read checks or concurrent activity')
    if failures:
        for message in failures:
            print('FAIL:', message)
        raise SystemExit(1)
    print('PASS: isolated RPC role, output and pagination checks; unchanged fixture snapshots.')
    print('Snapshot comparison does not prove absence of writes to unrelated data; inspect SQL and use a read-only transaction test as well.')


if __name__ == '__main__':
    main()
