"""Product write contracts using a mocked PostgREST, not a live database."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, caller_headers, current_profile

ID = "00000000-0000-4000-8000-000000000001"
PRODUCT = {"id": ID, "sku": "SKU-1", "name": "Beras", "category": None,
           "unit": "pcs", "supplier_id": None, "min_stock": 3, "stock": 0,
           "qr_code": None, "created_at": "2026-12-26T00:00:00Z", "stock_status": "habis"}


class ProductWriteTest(unittest.TestCase):
    def setUp(self):
        self.role, self.calls, self.mode = "owner", [], "ok"
        app.dependency_overrides[current_profile] = lambda: Profile(id=ID, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {"Authorization": "Bearer fixture", "apikey": "fixture"}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ, SUPABASE_URL="https://fixture.invalid", SUPABASE_ANON_KEY="fixture"))
        self.client = self.enterContext(TestClient(app))
        app.state.client = httpx.AsyncClient(base_url="https://fixture.invalid", transport=httpx.MockTransport(self.upstream))

    def upstream(self, req):
        self.calls.append(req)
        if req.url.path.endswith('/rpc/manager_product_financials'):
            if self.mode == 'rpc_error' or (self.mode == 'after_write' and any(x.method == 'PATCH' for x in self.calls)):
                return httpx.Response(503, json={'code': 'PGRST003'})
            if self.mode == 'rpc_missing': return httpx.Response(200, json=[])
            if self.mode == 'rpc_extra': return httpx.Response(200, json=[{'product_id': ID, 'buy_price': '15.00'}, {'product_id': '00000000-0000-4000-8000-000000000002', 'buy_price': '10'}])
            return httpx.Response(200, json=[{'product_id': ID, 'buy_price': '15.00'}])
        if req.method == 'GET' and self.mode == 'permission_read':
            return httpx.Response(403, json={'code': '42501'})
        if req.method in ('POST', 'PATCH'):
            if self.mode == 'duplicate': return httpx.Response(409, json={'code': '23505'})
            if self.mode == 'permission': return httpx.Response(403, json={'code': '42501'})
            if self.mode == 'empty_write': return httpx.Response(200, json=[])
            return httpx.Response(200, json=[{**PRODUCT, 'buy_price': 'secret', 'unknown_field': 'omit'}])
        return httpx.Response(200, json=[] if self.mode == 'missing_product' else [PRODUCT])

    def assert_safe_write(self, req):
        self.assertEqual(req.url.path, '/rest/v1/products')
        self.assertEqual(req.headers['prefer'], 'return=representation')
        self.assertNotIn('*', req.url.params['select'])
        self.assertNotIn('buy_price', req.url.params['select'])
        self.assertNotIn('stock_status', req.url.params['select'])
        self.assertIn('id', req.url.params['select'].split(','))

    def test_create_owner_and_admin_no_post_write_rpc(self):
        for role in ('owner', 'admin'):
            self.role = role; self.calls.clear(); self.mode = 'rpc_error'
            response = self.client.post('/api/v1/products', json={'sku':'SKU-1','name':'Beras','buy_price':'15.00'})
            self.assertEqual(response.status_code, 201)
            self.assertEqual(response.json()['id'], ID)
            self.assertEqual(response.json()['stock_status'], 'habis')
            self.assertNotIn('buy_price', response.json())
            self.assertNotIn('unknown_field', response.json())
            self.assertEqual(len(self.calls), 1)
            self.assert_safe_write(self.calls[0])
            self.assertEqual(json.loads(self.calls[0].content)['buy_price'], '15.00')
            self.assertNotIn('stock', json.loads(self.calls[0].content))

    def test_update_owner_admin_partial_and_no_post_write_rpc(self):
        for role in ('owner', 'admin'):
            self.role = role; self.calls.clear(); self.mode = 'after_write'
            response = self.client.patch('/api/v1/products/'+ID, json={'name':'Baru'})
            self.assertEqual(response.status_code, 200)
            self.assertNotIn('buy_price', response.json())
            self.assertEqual([x.method for x in self.calls], ['GET','POST','PATCH'])
            self.assertEqual(self.calls[0].url.path, '/rest/v1/inventory_products_operational')
            self.assertEqual(response.json()['stock_status'], 'habis')
            self.assertTrue(self.calls[1].url.path.endswith('/rpc/manager_product_financials'))
            self.assert_safe_write(self.calls[2])
            self.assertEqual(json.loads(self.calls[2].content), {'name':'Baru'})
            self.assertEqual(self.calls[2].url.params['id'], 'eq.'+ID)

    def test_create_success_without_representation_does_not_claim_failure(self):
        self.mode = 'empty_write'
        response = self.client.post('/api/v1/products', json={'sku':'X', 'name':'X'})
        self.assertEqual(response.status_code, 201)
        self.assertTrue(response.json()['saved'])
        self.assertIsNone(response.json()['id'])
        self.assertIn('Periksa daftar', response.json()['message'])
        self.assertEqual(len(self.calls), 1)

    def test_update_price_only_and_nullable_field(self):
        for body in ({"buy_price": "42.75"}, {"category": None}):
            self.calls.clear()
            response = self.client.patch('/api/v1/products/' + ID, json=body)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(json.loads(self.calls[-1].content), body)
            self.assert_safe_write(self.calls[-1])

    def test_stock_status_is_derived_without_followup_read(self):
        from backend.operations import product_write_response
        for stock, minimum, expected in ((0, 3, 'habis'), (3, 3, 'rendah'), (4, 3, 'aman')):
            result = product_write_response({**PRODUCT, 'stock': stock, 'min_stock': minimum, 'buy_price': 'secret'})
            self.assertEqual(result['stock_status'], expected)
            self.assertNotIn('buy_price', result)
        uncertain = product_write_response({'id': ID})
        self.assertTrue(uncertain['saved'])
        self.assertIn('Periksa daftar', uncertain['message'])

    def test_operational_view_permission_error_is_not_retried(self):
        self.mode = 'permission_read'
        response = self.client.patch('/api/v1/products/' + ID, json={'name': 'Baru'})
        self.assertEqual(response.status_code, 403)
        self.assertEqual([request.method for request in self.calls], ['GET'])

    def test_staff_denied_before_database(self):
        self.role='staf'
        self.assertEqual(self.client.post('/api/v1/products',json={'sku':'X','name':'X'}).status_code,403)
        self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'name':'X'}).status_code,403)
        self.assertFalse(self.calls)

    def test_rpc_failure_before_update_never_writes(self):
        for mode in ('rpc_error','rpc_missing','rpc_extra'):
            self.mode=mode; self.calls.clear()
            response=self.client.patch('/api/v1/products/'+ID,json={'min_stock':4})
            self.assertIn(response.status_code,(502,503))
            self.assertEqual([x.method for x in self.calls],['GET','POST'])
            self.assertNotIn('buy_price',self.calls[0].url.params['select'])

    def test_not_found_invalid_duplicate_and_permission(self):
        self.mode='missing_product'
        self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'name':'X'}).status_code,404)
        self.calls.clear(); self.mode='ok'
        self.assertEqual(self.client.post('/api/v1/products',json={'sku':'X','name':'X','stock':2}).status_code,422)
        self.assertFalse(self.calls)
        self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'stock':2}).status_code,422)
        self.assertFalse(self.calls)
        for mode, expected in (('duplicate',409),('permission',403)):
            self.mode=mode; self.calls.clear()
            self.assertEqual(self.client.post('/api/v1/products',json={'sku':'X','name':'X'}).status_code,expected)
            self.assertEqual(len(self.calls),1)


if __name__ == '__main__':
    unittest.main()
