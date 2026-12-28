"""Read-only post-lockdown role checks; provide private environment credentials.

Required: TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY, TEST_ANON_JWT,
TEST_OWNER_TOKEN, TEST_ADMIN_TOKEN, TEST_STAFF_TOKEN, TEST_PRODUCT_ID,
TEST_SALE_ID, TEST_PO_ID, TEST_AGENT_RUN_ID. Fixtures must be visible to both
managers. Never print JWTs, response bodies, or financial values. Run only with
approval, after deployment; mock tests cannot establish database security.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def call(base, key, token, path, params=None, payload=None):
    url = base.rstrip('/') + path
    if params:
        url += '?' + urllib.parse.urlencode(params)
    headers = {'apikey': key}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    if payload is not None:
        headers['Content-Type'] = 'application/json'
    req = urllib.request.Request(url, data=json.dumps(payload).encode() if payload is not None else None, headers=headers)
    try:
        with urllib.request.build_opener(_NoRedirect()).open(req, timeout=15) as response:
            return response.status, json.load(response)
    except urllib.error.HTTPError as error:
        try:
            return error.code, json.load(error)
        except (ValueError, OSError):
            return error.code, None


def denied(status, body, anonymous=False):
    # PostgREST may map PostgreSQL 42501 to 401 for anon and 403 for a user.
    # Invalid/expired JWT 401 (e.g. PGRST301/303) is never a permission PASS.
    return isinstance(body, dict) and body.get('code') == '42501' and (status == 403 or (anonymous and status == 401))


def main():
    names = ('TEST_SUPABASE_URL', 'TEST_SUPABASE_ANON_KEY', 'TEST_ANON_JWT',
             'TEST_OWNER_TOKEN', 'TEST_ADMIN_TOKEN', 'TEST_STAFF_TOKEN', 'TEST_PRODUCT_ID',
             'TEST_SALE_ID', 'TEST_PO_ID', 'TEST_AGENT_RUN_ID')
    missing = [name for name in names if not os.environ.get(name)]
    if missing:
        raise SystemExit('Missing environment variable names: ' + ', '.join(missing))
    env = os.environ
    base, key = env['TEST_SUPABASE_URL'], env['TEST_SUPABASE_ANON_KEY']
    ids = {'products': env['TEST_PRODUCT_ID'], 'inventory_products': env['TEST_PRODUCT_ID'], 'sales': env['TEST_SALE_ID']}
    failures = []
    manager_fixtures = {name: set() for name in ('purchase_orders', 'agent_runs')}
    for role, token_key in (('owner', 'TEST_OWNER_TOKEN'), ('admin', 'TEST_ADMIN_TOKEN'), ('staf', 'TEST_STAFF_TOKEN')):
        token = env[token_key]
        status, user = call(base, key, token, '/auth/v1/user')
        if status != 200 or not isinstance(user, dict) or not user.get('id'):
            failures.append(role + ': invalid token; authorization inconclusive')
            continue
        status, profiles = call(base, key, token, '/rest/v1/profiles', {'select': 'id,role', 'id': 'eq.' + user['id']})
        if status != 200 or not isinstance(profiles, list) or len(profiles) != 1 or profiles[0].get('role') != role:
            failures.append(role + ': profile/role validation failed')
            continue
        for table, field, columns in (('products', 'buy_price', 'id,sku,name,stock'),
                                       ('sales', 'unit_price', 'id,product_id,qty,sold_on')):
            status, rows = call(base, key, token, '/rest/v1/' + table, {'select': columns, 'id': 'eq.' + ids[table]})
            if status != 200 or not isinstance(rows, list) or len(rows) != 1 or rows[0].get('id') != ids[table]:
                failures.append(role + ': operational fixture unavailable in ' + table)
            for params in ({'select': field, 'id': 'eq.' + ids[table]},
                           {'select': 'id', 'order': field + '.asc', 'limit': '1'},
                           {'select': 'id', field: 'gte.0', 'limit': '1'}):
                status, body = call(base, key, token, '/rest/v1/' + table, params)
                if not denied(status, body):
                    failures.append(role + ': financial select/filter/sort denial inconclusive for ' + table)
            status, rows = call(base, key, token, '/rest/v1/' + table, {'select': '*', 'id': 'eq.' + ids[table]})
            if status == 200:
                if not isinstance(rows, list) or len(rows) != 1 or field in rows[0]:
                    failures.append(role + ': wildcard leaked or fixture unavailable for ' + table)
            elif not denied(status, rows):
                failures.append(role + ': wildcard denial inconclusive for ' + table)
        status, rows = call(base, key, token, '/rest/v1/inventory_products_operational',
                            {'select': 'id,sku,name,stock,stock_status', 'id': 'eq.' + ids['products']})
        if status != 200 or not isinstance(rows, list) or len(rows) != 1 or rows[0].get('id') != ids['products'] or 'buy_price' in rows[0]:
            failures.append(role + ': operational inventory view fixture unavailable or invalid')
        status, body = call(base, key, token, '/rest/v1/inventory_products', {'select': 'buy_price', 'id': 'eq.' + ids['products']})
        if not denied(status, body):
            failures.append(role + ': legacy view financial denial inconclusive')
        status, body = call(base, key, token, '/rest/v1/sales', {'select': 'id,products(buy_price)', 'id': 'eq.' + ids['sales']})
        if not denied(status, body):
            failures.append(role + ': nested financial denial inconclusive')
        for rpc, idkey, fixture, expected in (
            ('manager_product_financials', 'product_id', env['TEST_PRODUCT_ID'], {'product_id', 'buy_price'}),
            ('manager_sales_financials', 'sale_id', env['TEST_SALE_ID'], {'sale_id', 'product_id', 'sold_on', 'unit_price'})):
            status, rows = call(base, key, token, '/rest/v1/rpc/' + rpc, payload={'p_ids': [fixture], 'p_limit': 1, 'p_offset': 0})
            if role == 'staf':
                if not denied(status, rows):
                    failures.append(role + ': manager RPC denial inconclusive')
            elif status != 200 or not isinstance(rows, list) or len(rows) != 1 or rows[0].get(idkey) != fixture or set(rows[0]) != expected:
                failures.append(role + ': manager RPC fixture/contract failed')
        status, data = call(base, key, token, '/rest/v1/rpc/inventory_summary', payload={'p_days': 7, 'p_warning': 30})
        keys = {'sku', 'low', 'empty', 'value', 'expiry_days', 'expiring', 'expired', 'units', 'revenue', 'attention', 'activities', 'trend'}
        nested = {'attention': {'sku', 'name', 'stock', 'min_stock'}, 'activities': {'type', 'qty', 'name', 'created_at'}, 'trend': {'day', 'masuk', 'keluar', 'terjual'}}
        if status != 200 or not isinstance(data, dict) or set(data) != keys:
            failures.append(role + ': dashboard contract failed')
        else:
            if any(not isinstance(data.get(k), (int, float)) or isinstance(data.get(k), bool) for k in ('sku', 'low', 'empty', 'units', 'expiring', 'expired')):
                failures.append(role + ': dashboard operational metrics missing')
            if role == 'staf' and (data['value'] is not None or data['revenue'] is not None):
                failures.append(role + ': dashboard financial disclosure')
            if role != 'staf' and (not isinstance(data['value'], str) or not isinstance(data['revenue'], str)):
                failures.append(role + ': dashboard financial totals unavailable')
            for field, allowed in nested.items():
                if not isinstance(data[field], list) or any(not isinstance(row, dict) or set(row) != allowed for row in data[field]):
                    failures.append(role + ': dashboard nested contract failed for ' + field)
        for table, fixture in (('purchase_orders', env['TEST_PO_ID']), ('agent_runs', env['TEST_AGENT_RUN_ID'])):
            status, rows = call(base, key, token, '/rest/v1/' + table, {'select': 'id', 'id': 'eq.' + fixture})
            if role == 'staf':
                if not ((status == 200 and rows == []) or denied(status, rows)):
                    failures.append(role + ': manager history exposed or inconclusive for ' + table)
            elif status == 200 and isinstance(rows, list) and len(rows) == 1 and rows[0].get('id') == fixture:
                manager_fixtures[table].add(role)
            else:
                failures.append(role + ': manager fixture unavailable for ' + table)
    for table, seen in manager_fixtures.items():
        if seen != {'owner', 'admin'}:
            failures.append(table + ': positive manager fixture validation incomplete')
    token = env['TEST_ANON_JWT']
    # Root availability verifies a syntactically accepted anon JWT on PostgREST.
    status, _ = call(base, key, token, '/rest/v1/')
    if status != 200:
        failures.append('anon: JWT validation inconclusive (API root unavailable or token invalid)')
    for table, field in (('products', 'buy_price'), ('inventory_products', 'buy_price'), ('sales', 'unit_price')):
        for selected in ('id', field):
            status, body = call(base, key, token, '/rest/v1/' + table, {'select': selected, 'id': 'eq.' + ids[table]})
            if not denied(status, body, anonymous=True):
                failures.append('anon: operational/financial denial inconclusive for ' + table)
    status, body = call(base, key, token, '/rest/v1/inventory_products_operational', {'select': 'id', 'id': 'eq.' + ids['products']})
    if not denied(status, body, anonymous=True):
        failures.append('anon: operational inventory view denial inconclusive')
    for rpc in ('manager_product_financials', 'manager_sales_financials'):
        fixture = env['TEST_PRODUCT_ID'] if rpc == 'manager_product_financials' else env['TEST_SALE_ID']
        status, body = call(base, key, token, '/rest/v1/rpc/' + rpc, payload={'p_ids': [fixture], 'p_limit': 1, 'p_offset': 0})
        if not denied(status, body, anonymous=True):
            failures.append('anon: manager RPC denial inconclusive for ' + rpc)
    if failures:
        for failure in failures:
            print('FAIL:', failure)
        raise SystemExit(1)
    print('PASS: selected read-only role contracts; review additional relationships and test writes separately.')


if __name__ == '__main__':
    main()
