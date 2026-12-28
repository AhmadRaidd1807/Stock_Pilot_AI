"""Analytics calculations and HTTP contracts; PostgREST is mocked."""
import os
import unittest
from datetime import date
from unittest.mock import patch
import httpx
from fastapi.testclient import TestClient
from backend.analytics_engine import calculate
from backend.main import app
from backend.security import Profile, current_profile, caller_headers

ID='00000000-0000-4000-8000-000000000001'
SUP='00000000-0000-4000-8000-000000000002'
P={'id':ID,'sku':'X','name':'X','unit':'pcs','category':None,'supplier_id':SUP,'stock':4,'min_stock':2,'created_at':'2020-01-01T00:00:00Z','buy_price':'1.25'}
S={'id':SUP,'name':'Supplier','lead_time_days':3,'moq':5}
INCOMING={'remaining':2,'proposed':3,'awaiting_order':4}

class AnalyticsCalculationTest(unittest.TestCase):
    def test_missing_demand_is_unknown_not_zero(self):
        x=calculate(P,[],S,INCOMING,date(2026,12,27),30,7)
        self.assertIsNone(x['demand']['observed_daily_estimate'])
        self.assertIsNone(x['inventory']['days_of_cover'])
        self.assertIsNone(x['procurement']['recommended_quantity'])
        self.assertEqual(x['risk']['category'],'unknown')
    def test_reorder_moq_and_outstanding(self):
        sales=[{'sold_on':'2026-12-27','qty':30}]
        x=calculate({**P,'stock':2},sales,S,INCOMING,date(2026,12,27),30,7,coverage_verified=True,min_sales_days=1)
        self.assertEqual(x['procurement']['inventory_position'],4)
        self.assertEqual(x['procurement']['draft_proposed'],3)
        self.assertEqual(x['procurement']['approved_unordered'],4)
        self.assertIsNone(x['procurement']['recommended_quantity'])
        self.assertEqual(x['quality_details']['recommendation_reason'],'incoming_eta_unknown')
        self.assertIsNone(x['procurement']['estimated_cost'])
        no_incoming=calculate({**P,'stock':2},sales,S,{**INCOMING,'remaining':0},date(2026,12,27),30,7,coverage_verified=True,min_sales_days=1)
        self.assertEqual(no_incoming['procurement']['recommended_quantity'],10)
        self.assertEqual(no_incoming['procurement']['estimated_cost'],'12.50')
        self.assertEqual(x['inventory']['days_of_cover'],'2.00')
    def test_verified_zero_and_zero_stock(self):
        no_sales=calculate(P,[],S,INCOMING,date(2026,12,27),30,7,coverage_verified=True)
        self.assertEqual(no_sales['forecast']['daily'],'0.00')
        self.assertIsNone(no_sales['inventory']['days_of_cover'])
        self.assertEqual(no_sales['data_quality'],'verified_zero_recorded_sales')
        empty=calculate({**P,'stock':0},[{'sold_on':'2026-12-27','qty':30}],S,INCOMING,date(2026,12,27),30,7,coverage_verified=True,min_sales_days=1)
        self.assertEqual(empty['inventory']['days_of_cover'],'0.00')
        self.assertEqual(empty['inventory']['stockout_date_current_stock_only'],'2026-12-27')

    def test_unverified_sales_never_generate_estimates(self):
        x=calculate(P,[{'sold_on':'2026-12-27','qty':30}],S,INCOMING,date(2026,12,27),30,7)
        self.assertEqual(x['demand']['recorded_total'],30)
        self.assertIsNone(x['forecast']['daily'])
        self.assertIsNone(x['procurement']['recommended_quantity'])
        self.assertEqual(x['risk']['category'],'unknown')

    def test_new_product_and_invalid_dates(self):
        new={**P,'created_at':'2026-12-26T23:00:00Z'}
        x=calculate(new,[{'sold_on':'2026-12-27','qty':2}],S,INCOMING,date(2026,12,27),30,7)
        self.assertEqual(x['data_quality'],'new_product')
        self.assertIsNone(x['forecast']['daily'])
        with self.assertRaises(ValueError): calculate(P,[{'sold_on':'2026-12-28','qty':1}],S,INCOMING,date(2026,12,27),30,7)
    def test_staff_has_no_procurement_or_financial_data(self):
        x=calculate(P,[{'sold_on':'2026-12-27','qty':30}],S,None,date(2026,12,27),30,7)
        self.assertNotIn('procurement',x)
        self.assertNotIn('buy_price',str(x))

class AnalyticsApiTest(unittest.TestCase):
    def setUp(self):
        self.role='staf'; self.calls=[]; self.rpc_fail=False
        app.dependency_overrides[current_profile]=lambda: Profile(id=ID,role=self.role,full_name='QA',created_at='')
        app.dependency_overrides[caller_headers]=lambda: {'Authorization':'Bearer fixture','apikey':'fixture'}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ,SUPABASE_URL='https://fixture.invalid',SUPABASE_ANON_KEY='fixture',STOCKPILOT_TRUSTED_COVERAGE_ENABLED='false'))
        self.client=self.enterContext(TestClient(app))
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(self.upstream))
    def upstream(self,req):
        self.calls.append(req)
        if req.url.path.endswith('/inventory_products_operational'): return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':f"{req.url.params.get('offset','0')}-{req.url.params.get('offset','0')}/{int(req.url.params.get('offset','0'))+1}"})
        if req.url.path.endswith('/suppliers'): return httpx.Response(200,json=[S],headers={'content-range':'0-0/1'})
        if req.url.path.endswith('/product_batches'): return httpx.Response(200,json=[],headers={'content-range':'*/0'})
        if req.url.path.endswith('/sales'): return httpx.Response(200,json=[],headers={'content-range':'*/0'})
        if req.url.path.endswith('/po_outstanding'): return httpx.Response(200,json=[],headers={'content-range':'*/0'})
        if req.url.path.endswith('/rpc/manager_product_financials'):
            return httpx.Response(503,json={'code':'PGRST003'}) if self.rpc_fail else httpx.Response(200,json=[{'product_id':ID,'buy_price':'1.25'}])
        return httpx.Response(404,json={'code':'PGRST202'})
    def test_staff_operational_without_financial_calls(self):
        response=self.client.get('/api/v1/analytics/products')
        self.assertEqual(response.status_code,200)
        self.assertNotIn('procurement',response.json()['items'][0])
        self.assertFalse(any('financial' in r.url.path or 'po_outstanding' in r.url.path or 'sales_coverage_snapshot' in r.url.path for r in self.calls))
        self.assertEqual(self.client.get('/api/v1/analytics/recommendations').status_code,403)
    def test_manager_and_invalid_input(self):
        self.role='owner'
        response=self.client.get('/api/v1/analytics/products?limit=1')
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json()['items'][0]['procurement']['inventory_value'],'5.00')
        self.assertTrue(any('manager_product_financials' in r.url.path for r in self.calls))
        self.assertEqual(self.client.get('/api/v1/analytics/products?days=8').status_code,422)
        self.assertEqual(self.client.get('/api/v1/analytics/products?sort=buy_price').status_code,422)
    def test_financial_rpc_failure_is_closed(self):
        self.role='admin'; self.rpc_fail=True
        response=self.client.get('/api/v1/analytics/products')
        self.assertEqual(response.status_code,503)
        self.assertFalse(any(r.url.path.endswith('/po_outstanding') for r in self.calls))
        self.assertTrue(all('buy_price' not in r.url.params.get('select','') for r in self.calls))
    def test_pagination_and_search_use_operational_projection(self):
        response=self.client.get('/api/v1/analytics/products?limit=10&offset=5&sort=sku&q=beras')
        self.assertEqual(response.status_code,200)
        params=self.calls[0].url.params
        self.assertEqual(params['offset'],'5')
        self.assertEqual(params['limit'],'11')
        self.assertEqual(params['order'],'sku.asc,id.asc')
        self.assertIn('beras',params['or'])
        self.assertNotIn('buy_price',params['select'])
    def test_enabled_missing_rpc_falls_back_only_to_unverified_reads(self):
        with patch.dict(os.environ,{'STOCKPILOT_TRUSTED_COVERAGE_ENABLED':'true'}):
            response=self.client.get('/api/v1/analytics/products')
        self.assertEqual(response.status_code,200)
        item=response.json()['items'][0]
        self.assertEqual(item['quality_details']['coverage_snapshot'],'unavailable')
        self.assertFalse(item['quality_details']['forecast_eligible'])
        self.assertTrue(any(r.url.path.endswith('/rpc/sales_coverage_snapshot') for r in self.calls))

    def test_unauthenticated(self):
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get('/api/v1/analytics/products').status_code,401)

if __name__=='__main__': unittest.main()
