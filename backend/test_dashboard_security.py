"""Dashboard API contract tests with mocked PostgREST; not database security tests."""
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, caller_headers, current_profile

UID = "00000000-0000-4000-8000-000000000001"


def fixture():
    return {"sku":1,"low":1,"empty":0,"value":"100.00","expiry_days":30,
            "expiring":0,"expired":0,"units":4,"revenue":"200.00",
            "attention":[{"sku":"A","name":"Item","stock":1,"min_stock":2,"buy_price":"50"}],
            "activities":[{"type":"out","qty":4,"name":"Item","created_at":"2026-12-26T00:00:00Z","unit_price":"50"}],
            "trend":[{"day":"2026-12-26","masuk":0,"keluar":4,"terjual":4,"revenue":"200"}],
            "secret":"must-not-escape"}


class DashboardSecurityTest(unittest.TestCase):
    def setUp(self):
        self.role, self.calls, self.status, self.payload = 'owner', [], 200, fixture()
        app.dependency_overrides[current_profile] = lambda: Profile(id=UID, role=self.role, full_name='QA', created_at='')
        app.dependency_overrides[caller_headers] = lambda: {'Authorization':'Bearer fixture','apikey':'fixture'}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ, SUPABASE_URL='https://fixture.invalid', SUPABASE_ANON_KEY='fixture', EXPIRY_WARNING_DAYS='30'))
        self.client = self.enterContext(TestClient(app))
        app.state.client = httpx.AsyncClient(base_url='https://fixture.invalid', transport=httpx.MockTransport(self.upstream))

    def upstream(self, req):
        self.calls.append(req)
        return httpx.Response(self.status, json=self.payload)

    def test_roles_and_nested_allowlist(self):
        for role in ('owner','admin','staf'):
            self.role=role; self.calls.clear()
            response=self.client.get('/api/v1/dashboard/summary?days=7')
            if role=='staf':
                self.assertEqual(response.status_code,403)
                self.assertFalse(self.calls)
                continue
            self.assertEqual(response.status_code,200)
            data=response.json()
            self.assertEqual(data['value'],None if role=='staf' else '100.00')
            self.assertEqual(data['revenue'],None if role=='staf' else '200.00')
            self.assertEqual(set(data),{'sku','low','empty','value','expiry_days','expiring','expired','units','revenue','attention','activities','trend'})
            self.assertEqual(set(data['attention'][0]),{'sku','name','stock','min_stock'})
            self.assertEqual(set(data['activities'][0]),{'type','qty','name','created_at'})
            self.assertEqual(set(data['trend'][0]),{'day','masuk','keluar','terjual'})
            self.assertEqual(len(self.calls),1)
            self.assertTrue(self.calls[0].url.path.endswith('/rpc/inventory_summary'))

    def test_empty_and_invalid_response(self):
        self.payload={**fixture(),'sku':0,'low':0,'value':'0','units':0,'revenue':'0','attention':[],'activities':[],'trend':[]}
        self.assertEqual(self.client.get('/api/v1/dashboard/summary').status_code,200)
        self.payload={'sku':0}
        self.assertEqual(self.client.get('/api/v1/dashboard/summary').status_code,502)

    def test_invalid_parameters_and_error_no_fallback(self):
        for days in (0,91):
            self.calls.clear()
            self.assertEqual(self.client.get('/api/v1/dashboard/summary?days='+str(days)).status_code,422)
            self.assertFalse(self.calls)
        with patch.dict(os.environ, EXPIRY_WARNING_DAYS='invalid'):
            self.calls.clear()
            self.assertEqual(self.client.get('/api/v1/dashboard/summary').status_code,500)
            self.assertFalse(self.calls)
        self.status=503; self.payload={'code':'PGRST003','message':'private data'}; self.calls.clear()
        response=self.client.get('/api/v1/dashboard/summary')
        self.assertEqual(response.status_code,503)
        self.assertNotIn('private data',response.text)
        self.assertEqual(len(self.calls),1)

    def test_unauthenticated(self):
        app.dependency_overrides.pop(current_profile)
        app.dependency_overrides.pop(caller_headers)
        self.assertEqual(self.client.get('/api/v1/dashboard/summary').status_code,401)
        self.assertFalse(self.calls)


if __name__ == '__main__': unittest.main()
