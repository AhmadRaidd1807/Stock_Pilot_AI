"""Mocked HTTP contract tests for paged operational and financial joins."""
import json
import os
import unittest
from unittest.mock import patch
from uuid import UUID

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, current_profile, caller_headers

A = "00000000-0000-4000-8000-000000000001"
B = "00000000-0000-4000-8000-000000000002"


class FinancialJoinTest(unittest.TestCase):
    def setUp(self):
        self.role, self.calls, self.mode = "owner", [], "ok"
        self.rows = [{"id": B, "stock": 2}, {"id": A, "stock": 1}]
        app.dependency_overrides[current_profile] = lambda: Profile(id=A, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {"Authorization": "Bearer fixture", "apikey": "fixture"}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ, SUPABASE_URL="https://test.invalid", SUPABASE_ANON_KEY="fixture"))
        self.client = self.enterContext(TestClient(app))
        app.state.client = httpx.AsyncClient(base_url="https://test.invalid", transport=httpx.MockTransport(self.upstream))

    def upstream(self, req):
        self.calls.append(req)
        if '/rpc/manager_' in req.url.path:
            if self.mode == "error":
                return httpx.Response(503, json={"code":"PGRST003"})
            ids = json.loads(req.content)["p_ids"]
            is_product = 'manager_product' in req.url.path
            idkey, price = ("product_id", "buy_price") if is_product else ("sale_id", "unit_price")
            values = {A: "12.00", B: "99.00"}
            result = [{idkey: item, price: values.get(item, str(UUID(item).int))} for item in reversed(ids)]
            if self.mode == "missing": result = result[:1] if len(result) > 1 else []
            if self.mode == "duplicate": result = [result[0], result[0]]
            if self.mode == "invalid": result[0][price] = None
            if self.mode == "extra": result.append({idkey: "00000000-0000-4000-8000-000000000003", price: "1.00"})
            return httpx.Response(200, json=result)
        return httpx.Response(200, json=self.rows)

    def test_manager_pages_join_by_id_and_preserve_filters(self):
        for role in ("owner", "admin"):
            for resource, rpc, price in (("products", "manager_product_financials", "buy_price"),
                                         ("sales", "manager_sales_financials", "unit_price")):
                with self.subTest(role=role, resource=resource):
                    self.calls.clear(); self.role = role
                    result = self.client.get('/api/v1/' + resource + '?limit=2&offset=5&q=abc').json()
                    self.assertEqual([x['id'] for x in result], [B, A])
                    self.assertEqual([x[price] for x in result], ['99.00', '12.00'])
                    self.assertEqual(len(self.calls), 2)
                    if resource == 'products':
                        self.assertEqual(self.calls[0].url.path, '/rest/v1/inventory_products_operational')
                    self.assertNotIn(price, self.calls[0].url.params['select'])
                    self.assertNotIn('*', self.calls[0].url.params['select'])
                    self.assertEqual(self.calls[0].url.params['offset'], '5')
                    self.assertEqual(self.calls[0].url.params['limit'], '2')
                    self.assertIn('abc', str(self.calls[0].url.params))
                    self.assertTrue(self.calls[1].url.path.endswith('/' + rpc))
                    self.assertEqual(json.loads(self.calls[1].content)['p_ids'], [B, A])
                    self.assertEqual(self.calls[1].headers['Authorization'], 'Bearer fixture')

    def test_batch_boundaries_and_explicit_rpc_limit(self):
        for count in (1, 25, 26, 100):
            with self.subTest(count=count):
                self.rows = [{"id": str(UUID(int=number))} for number in range(10, 10 + count)]
                expected = [row["id"] for row in self.rows]
                self.calls.clear()
                response = self.client.get('/api/v1/products?limit=' + str(count))
                self.assertEqual(response.status_code, 200)
                self.assertEqual([row["id"] for row in response.json()], expected)
                self.assertEqual(len(response.json()), count)
                payload = json.loads(self.calls[1].content)
                self.assertEqual(payload["p_ids"], expected)
                self.assertEqual(payload["p_limit"], count)
                self.assertEqual(payload["p_offset"], 0)
                self.assertEqual(len(self.calls), 2)

    def test_product_sort_and_filters_survive_operational_request(self):
        self.client.get('/api/v1/products?sort=stock&descending=true&stock_status=rendah&category=makanan&supplier_id='+A)
        params = self.calls[0].url.params
        self.assertEqual(params['order'], 'stock.desc,id')
        self.assertEqual(params['stock_status'], 'eq.rendah')
        self.assertEqual(params['category'], 'eq.makanan')
        self.assertEqual(params['supplier_id'], 'eq.' + A)

    def test_manager_detail_and_staff_operational_only(self):
        for resource, price in (("products", "buy_price"), ("sales", "unit_price")):
            self.rows = [{"id": A, "stock": 7, price: "untrusted"}]
            self.calls.clear(); self.role = "admin"
            response = self.client.get('/api/v1/' + resource + '/' + A)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()[price], "12.00")
            self.assertEqual(len(self.calls), 2)
            self.role = "staf"; self.calls.clear()
            response = self.client.get('/api/v1/' + resource + '/' + A)
            self.assertNotIn(price, response.json())
            if resource == 'products':
                self.assertEqual(len(self.calls),1)
                self.assertEqual(self.calls[0].url.path, '/rest/v1/assigned_products')
            else:
                self.assertEqual(response.status_code,403)
                self.assertFalse(self.calls)

    def test_errors_missing_and_ambiguous_never_fallback(self):
        for mode in ('error', 'missing', 'duplicate', 'invalid', 'extra'):
            for resource in ('products','sales'):
                self.calls.clear(); self.mode = mode
                response = self.client.get('/api/v1/' + resource)
                self.assertIn(response.status_code, (502, 503))
                self.assertEqual(len(self.calls), 2)
                self.assertNotIn('buy_price', self.calls[0].url.params['select'])
                self.assertNotIn('unit_price', self.calls[0].url.params['select'])

    def test_empty_page_skips_rpc(self):
        self.rows = []
        for resource in ('products','sales'):
            self.calls.clear()
            response = self.client.get('/api/v1/' + resource)
            self.assertEqual(response.json(), [])
            self.assertEqual(len(self.calls), 1)


if __name__ == '__main__':
    unittest.main()
