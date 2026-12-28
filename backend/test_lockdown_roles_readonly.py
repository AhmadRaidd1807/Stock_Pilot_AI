"""Unit checks for read-only role test runner; no database is contacted."""
import importlib.util
import os
from pathlib import Path
import unittest
from unittest.mock import patch

PATH = Path(__file__).resolve().parent.parent / 'supabase/tests/phase_4a0_lockdown_roles_readonly.py'
spec = importlib.util.spec_from_file_location('lockdown_roles', PATH)
roles = importlib.util.module_from_spec(spec)
spec.loader.exec_module(roles)


class RoleRunnerTests(unittest.TestCase):
    def test_401_requires_anonymous_postgres_denial(self):
        self.assertTrue(roles.denied(401, {'code': '42501'}, anonymous=True))
        self.assertFalse(roles.denied(401, {'code': 'PGRST301'}, anonymous=True))
        self.assertFalse(roles.denied(401, {'code': '42501'}))
        self.assertFalse(roles.denied(403, {'code': 'PGRST301'}))

    def test_all_roles_and_positive_history_fixtures(self):
        env = {name: name for name in ('TEST_SUPABASE_URL','TEST_SUPABASE_ANON_KEY','TEST_ANON_JWT',
               'TEST_OWNER_TOKEN','TEST_ADMIN_TOKEN','TEST_STAFF_TOKEN','TEST_PRODUCT_ID',
               'TEST_SALE_ID','TEST_PO_ID','TEST_AGENT_RUN_ID')}
        calls = []
        def fake(base, key, token, path, params=None, payload=None):
            role = {'TEST_OWNER_TOKEN':'owner','TEST_ADMIN_TOKEN':'admin','TEST_STAFF_TOKEN':'staf'}.get(token, 'anon')
            calls.append((role, path, params))
            if path == '/rest/v1/': return 200, {}
            if path == '/auth/v1/user': return 200, {'id': role}
            if path == '/rest/v1/profiles': return 200, [{'role': role}]
            if path.endswith('inventory_summary'):
                return 200, {'sku':1,'low':0,'empty':0,'units':1,'expiry_days':30,'expiring':0,'expired':0,
                             'value':None if role == 'staf' else '1','revenue':None if role == 'staf' else '1',
                             'attention':[],'activities':[],'trend':[]}
            if path.endswith('manager_product_financials') or path.endswith('manager_sales_financials'):
                if role in ('staf', 'anon'): return (401 if role == 'anon' else 403), {'code':'42501'}
                if path.endswith('manager_product_financials'): return 200, [{'product_id':env['TEST_PRODUCT_ID'], 'buy_price':1}]
                return 200, [{'sale_id':env['TEST_SALE_ID'], 'product_id':env['TEST_PRODUCT_ID'], 'sold_on':'2025-01-01', 'unit_price':1}]
            table=path.rsplit('/',1)[-1]
            if table in ('purchase_orders', 'agent_runs'):
                if role == 'staf': return 200, []
                return 200, [{'id':env['TEST_PO_ID' if table == 'purchase_orders' else 'TEST_AGENT_RUN_ID']}]
            if role == 'anon': return 401, {'code':'42501'}
            if params.get('select') == '*' or 'buy_price' in str(params) or 'unit_price' in str(params):
                return 403, {'code':'42501'}
            return 200, [{'id':env['TEST_SALE_ID' if table == 'sales' else 'TEST_PRODUCT_ID']}]
        with patch.dict(os.environ, env, clear=True), patch.object(roles, 'call', side_effect=fake):
            roles.main()
        def missing_manager_fixture(base, key, token, path, params=None, payload=None):
            if token == 'TEST_ADMIN_TOKEN' and path == '/rest/v1/agent_runs':
                return 200, []
            return fake(base, key, token, path, params, payload)
        with patch.dict(os.environ, env, clear=True), patch.object(roles, 'call', side_effect=missing_manager_fixture):
            with self.assertRaises(SystemExit):
                roles.main()
        for role in ('owner','admin','staf'):
            self.assertTrue(any(r == role and p == '/rest/v1/sales' and 'products(buy_price)' in str(q) for r,p,q in calls))
            self.assertTrue(any(r == role and p.endswith('inventory_summary') for r,p,q in calls))
        self.assertTrue(any(r == 'anon' and p.endswith('manager_sales_financials') for r,p,q in calls))


if __name__ == '__main__': unittest.main()
