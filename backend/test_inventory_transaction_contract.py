"""Mocked inventory-transaction HTTP contracts; not PostgreSQL tests."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, caller_headers, current_profile

ID = "00000000-0000-4000-8000-000000000001"
BATCH = "00000000-0000-4000-8000-000000000002"


class InventoryTransactionContractTest(unittest.TestCase):
    def setUp(self):
        self.role, self.calls, self.status, self.result = "owner", [], 200, ID
        app.dependency_overrides[current_profile] = lambda: Profile(id=ID, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {"Authorization": "Bearer fixture", "apikey": "fixture"}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ, SUPABASE_URL="https://fixture.invalid", SUPABASE_ANON_KEY="fixture"))
        self.client = self.enterContext(TestClient(app))
        app.state.client = httpx.AsyncClient(base_url="https://fixture.invalid", transport=httpx.MockTransport(self.upstream))

    def upstream(self, req):
        self.calls.append(req)
        self.assertEqual(req.headers['Authorization'], 'Bearer fixture')
        return httpx.Response(self.status, json=self.result)

    def test_in_out_for_all_roles_and_no_financial_lookup(self):
        for role in ('owner', 'admin', 'staf'):
            for kind in ('in', 'out'):
                self.role = role; self.calls.clear()
                response = self.client.post('/api/v1/stock-movements', json={'request_id': ID, 'product_id': ID, 'batch_id': BATCH, 'qty': 4, 'type': kind})
                if role == 'staf':
                    self.assertEqual(response.status_code,403)
                    self.assertFalse(self.calls)
                    continue
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json(), ID)
                self.assertEqual(len(self.calls), 1)
                req = self.calls[0]
                self.assertEqual(req.url.path, '/rest/v1/rpc/inventory_transaction')
                self.assertEqual(json.loads(req.content), {'p_id': ID, 'p_product': ID, 'p_batch': BATCH, 'p_kind': kind, 'p_qty': 4, 'p_reason': None})

    def test_adjustment_permissions_and_validation(self):
        body = {'request_id': ID, 'product_id': ID, 'qty': -1, 'type': 'adjustment', 'reason': 'Opname'}
        for role in ('owner', 'admin'):
            self.role = role; self.calls.clear()
            self.assertEqual(self.client.post('/api/v1/stock-movements', json=body).status_code, 200)
            self.assertEqual(len(self.calls), 1)
        self.role = 'staf'; self.calls.clear()
        self.assertEqual(self.client.post('/api/v1/stock-movements', json=body).status_code, 403)
        self.assertFalse(self.calls)
        self.role = 'admin'
        for patch_data in ({'reason': ''}, {'qty': 0}, {'type': 'in', 'qty': -1}):
            self.calls.clear()
            self.assertEqual(self.client.post('/api/v1/stock-movements', json={**body, **patch_data}).status_code, 422)
            self.assertFalse(self.calls)

    def test_admin_sale_and_replay_forward_identical_request(self):
        self.role = 'admin'
        body = {'request_id': ID, 'product_id': ID, 'batch_id': BATCH, 'qty': 2, 'unit_price': '123.45', 'sold_on': '2026-12-26'}
        for _ in range(2):
            response = self.client.post('/api/v1/sales', json=body)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json(), ID)
        self.assertEqual(len(self.calls), 2)
        self.assertEqual(self.calls[0].content, self.calls[1].content)
        sent = json.loads(self.calls[0].content)
        self.assertEqual(sent['p_id'], ID)
        self.assertEqual(sent['p_price'], '123.45')
        self.assertEqual(sent['p_kind'], 'sale')
        self.assertEqual(self.calls[0].url.path, '/rest/v1/rpc/inventory_transaction')

    def test_changed_sale_request_conflict_and_permission_error(self):
        self.role = 'admin'
        body = {'request_id': ID, 'product_id': ID, 'batch_id': BATCH,
                'qty': 2, 'unit_price': '123.45', 'sold_on': '2026-12-26'}
        for code, upstream, expected in [('23505', 409, 409), ('42501', 403, 403), ('23514', 409, 422)]:
            self.calls.clear(); self.status = upstream; self.result = {'code': code, 'message': 'private price'}
            response = self.client.post('/api/v1/sales', json={**body, 'unit_price': '124.45'})
            self.assertEqual(response.status_code, expected)
            self.assertNotIn('private price', response.text)
            self.assertEqual(len(self.calls), 1)
            self.assertTrue(self.calls[0].url.path.endswith('/rpc/inventory_transaction'))

    def test_database_failures_do_not_trigger_fallback(self):
        body = {'request_id': ID, 'product_id': ID, 'batch_id': BATCH, 'qty': 2, 'type': 'out'}
        for code, upstream, expected in [('23514', 409, 422), ('23503', 409, 422), ('23505', 409, 409), ('42501', 403, 403), ('PGRST003', 503, 503)]:
            self.status, self.result, self.calls = upstream, {'code': code, 'message': 'hidden financial upstream detail'}, []
            response = self.client.post('/api/v1/stock-movements', json=body)
            self.assertEqual(response.status_code, expected)
            self.assertNotIn('hidden financial', response.text)
            self.assertEqual(len(self.calls), 1)
            self.assertTrue(self.calls[0].url.path.endswith('/rpc/inventory_transaction'))


if __name__ == '__main__':
    unittest.main()
