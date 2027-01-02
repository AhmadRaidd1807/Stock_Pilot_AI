"""Mock tests for counted report pages and role-based finance."""
import os, unittest
from datetime import datetime, timedelta
from backend.analytics import JAKARTA
from unittest.mock import patch
import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile,current_profile,caller_headers
from backend.test_analytics import ID

class ReportDataTest(unittest.TestCase):
    def setUp(self):
        self.role='owner'; self.calls=[]; self.over=False
        self.today=datetime.now(JAKARTA).date()
        self.sold_on=(self.today-timedelta(days=1)).isoformat()
        app.dependency_overrides[current_profile]=lambda:Profile(id=ID,role=self.role,full_name='QA',created_at='')
        app.dependency_overrides[caller_headers]=lambda:{'Authorization':'Bearer fixture','apikey':'fixture'}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ,SUPABASE_URL='https://fixture.invalid',SUPABASE_ANON_KEY='fixture'))
        self.client=self.enterContext(TestClient(app))
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(self.upstream))
    def upstream(self,req):
        self.calls.append(req)
        if req.url.path.endswith('/rpc/manager_sales_financials'):
            return httpx.Response(200,json=[{'sale_id':ID,'unit_price':'4.50'}])
        return httpx.Response(200,json=[{'id':ID,'product_id':ID,'qty':2,'sold_on':self.sold_on,'unit_price':'secret'}],headers={'content-range':'0-0/2001' if self.over else '0-0/1'})
    def test_staff_projection_and_manager_rpc(self):
        for role in ('staf','admin'):
            self.role=role
            self.assertEqual(self.client.get('/api/v1/analytics/report-data/sales').status_code,403)
            self.assertFalse(self.calls)
        self.role='owner'
        r=self.client.get('/api/v1/analytics/report-data/sales',params={'limit':100,'start':self.sold_on,'end':self.today.isoformat()})
        self.assertEqual(r.status_code,200)
        self.assertNotIn('unit_price',self.calls[0].url.params['select'])
        self.assertEqual(self.calls[0].url.params['and'],f'(sold_on.gte.{self.sold_on},sold_on.lte.{self.today})')
        self.calls.clear()
        r=self.client.get('/api/v1/analytics/report-data/sales')
        self.assertEqual(r.status_code,200); self.assertEqual(r.json()['items'][0]['unit_price'],'4.50')
        self.assertTrue(self.calls[-1].url.path.endswith('/rpc/manager_sales_financials'))
    def test_cap_and_invalid_dates(self):
        self.over=True
        self.assertEqual(self.client.get('/api/v1/analytics/report-data/sales').status_code,422)
        self.assertEqual(self.client.get('/api/v1/analytics/report-data/sales?start=2026-12-27&end=2026-12-01').status_code,422)
    def test_no_auth(self):
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get('/api/v1/analytics/report-data/sales').status_code,401)

if __name__=='__main__': unittest.main()
