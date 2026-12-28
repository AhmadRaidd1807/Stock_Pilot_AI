"""Quality/calendar and pagination checks using deterministic data and mocks."""
import unittest
from datetime import date, datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
import httpx
from fastapi import HTTPException
from backend.analytics_engine import calculate
from backend.analytics import checked_range, read_bounded, fetch
from backend.analytics_policy import DEFAULT_POLICY
from backend.test_analytics import P, S, INCOMING

class QualityTest(unittest.TestCase):
    def test_observed_rates_without_coverage(self):
        sales=[{'sold_on':'2026-12-25','qty':4},{'sold_on':'2026-12-26','qty':2}]
        out=calculate(P,sales,S,INCOMING,date(2026,12,26),30,7,reference_date=date(2026,12,27))
        self.assertEqual(out['demand']['observed_per_calendar_day'],'0.20')
        self.assertEqual(out['demand']['observed_per_sales_day'],'3.00')
        self.assertEqual(out['demand']['last_recorded_sale_in_window'],'2026-12-26')
        self.assertIsNone(out['demand']['last_recorded_sale_all_history'])
        self.assertFalse(out['quality_details']['forecast_eligible'])
        self.assertIsNone(out['forecast']['daily'])
        self.assertEqual(out['demand']['days_since_last_sale_in_window'],1)
    def test_product_creation_jakarta_and_partial_day(self):
        product={**P,'created_at':'2026-12-26T18:00:00Z','stock':0}
        out=calculate(product,[],S,INCOMING,date(2026,12,26),30,7,reference_date=date(2026,12,27))
        self.assertEqual(out['quality_details']['product_creation_date'],'2026-12-27')
        self.assertEqual(out['quality_details']['observed_days'],0)
        self.assertFalse(out['quality_details']['partial_current_day_included'])
        self.assertTrue(out['risk']['out_of_stock'])
        self.assertEqual(out['risk']['category'],'unknown')
        self.assertIsNone(out['forecast']['daily'])
    def test_creation_day_is_excluded_from_observed_rate(self):
        product={**P,'created_at':'2026-12-20T05:00:00Z'}
        sales=[{'sold_on':'2026-12-20','qty':30},{'sold_on':'2026-12-21','qty':6}]
        out=calculate(product,sales,S,INCOMING,date(2026,12,26),30,7,reference_date=date(2026,12,27))
        self.assertEqual(out['demand']['recorded_total'],36)
        self.assertEqual(out['quality_details']['observed_days'],6)
        self.assertEqual(out['demand']['observed_total_in_effective_window'],6)
        self.assertEqual(out['demand']['observed_per_calendar_day'],'1.00')

    def test_low_evidence_observed_trend_unknown(self):
        sales=[{'sold_on':'2026-12-25','qty':5}]
        out=calculate(P,sales,S,None,date(2026,12,26),30,7)
        self.assertEqual(out['demand']['observed_trend'],'unknown')
        self.assertIn('coverage_unverified',out['quality_flags'])
        self.assertFalse(out['quality_details']['forecast_eligible'])

    def test_verified_insufficient_sales_and_missing_supplier(self):
        sales=[{'sold_on':'2026-12-25','qty':4}]
        out=calculate(P,sales,None,INCOMING,date(2026,12,26),30,7,coverage_verified=True)
        self.assertEqual(out['quality_details']['forecast_reason'],'insufficient_sales_days')
        self.assertFalse(out['quality_details']['recommendation_eligible'])
        self.assertTrue(out['risk']['supplier_missing'])
    def test_verified_zero_and_buffer_explanation(self):
        out=calculate(P,[],S,INCOMING,date(2026,12,26),30,7,coverage_verified=True,buffer_days=5,review_days=11)
        self.assertTrue(out['quality_details']['verified_zero_sales'])
        self.assertTrue(out['quality_details']['forecast_eligible'])
        self.assertIn('5 hari',out['assumptions'][1])
        self.assertIn('11 hari',out['assumptions'][1])
    def test_future_rejected_and_backdated_before_creation_flagged(self):
        with self.assertRaises(ValueError): calculate(P,[{'sold_on':'2026-12-27','qty':1}],S,None,date(2026,12,26),30,7)
        created={**P,'created_at':'2026-12-20T00:00:00Z'}
        out=calculate(created,[{'sold_on':'2026-12-10','qty':1}],S,None,date(2026,12,26),30,7)
        self.assertIsNone(out['demand']['observed_per_calendar_day'])
        self.assertTrue(any('backdated' in item for item in out['warnings']))
    def test_policy_validation_and_invalid_numeric_data(self):
        from backend.analytics_policy import AnalyticsPolicy
        for kwargs in ({'min_sales_days':0},{'review_days':True},{'related_page_size':50,'max_related_rows':10},{'provisional_forecast_enabled':True}):
            with self.assertRaises(ValueError): AnalyticsPolicy(**kwargs)
        for invalid in (float('nan'),float('inf'),1.5,True):
            with self.assertRaises(ValueError): calculate(P,[{'sold_on':'2026-12-25','qty':invalid}],S,None,date(2026,12,26),30,7)

    def test_ranges_reject_malformed_and_gaps(self):
        self.assertEqual(checked_range('0-1/2',0,2),2)
        self.assertEqual(checked_range('*/0',0,0),0)
        for header,offset,n in [('0-2/3',0,2),('2-3/4',1,2),('*/3',0,0),('0-1/*',0,2),('garbage',0,1)]:
            with self.subTest(header=header):
                with self.assertRaises(HTTPException): checked_range(header,offset,n)

class PaginationTest(unittest.IsolatedAsyncioTestCase):
    async def test_api_excludes_current_jakarta_day(self):
        now=datetime(2026,12,27,0,30,tzinfo=timezone.utc)
        captured=[]
        def handler(req):
            captured.append(req)
            if req.url.path.endswith('/rpc/sales_coverage_snapshot'):
                return httpx.Response(404,json={'code':'PGRST202'})
            if req.url.path.endswith('/inventory_products_operational'):
                return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/suppliers'):
                return httpx.Response(200,json=[S],headers={'content-range':'0-0/1'})
            return httpx.Response(200,json=[],headers={'content-range':'*/0'})
        async with httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(handler)) as client:
            request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(client=client)))
            with patch('backend.analytics.datetime') as clock:
                clock.now.return_value=now.astimezone(timezone(__import__('datetime').timedelta(hours=7)))
                page=await fetch(request,{},SimpleNamespace(role='staf'),30,14,1,0)
        sales=[r for r in captured if r.url.path.endswith('/sales')][0]
        self.assertIn('sold_on.lte.2026-12-26',sales.url.params['and'])
        self.assertEqual(page['items'][0]['period_end'],'2026-12-26')
        self.assertTrue(page['items'][0]['as_of'].startswith('2026-12-27'))

    async def test_global_last_sale_uses_single_bounded_scan(self):
        uid=P['id']; sale_id='00000000-0000-4000-8000-000000000009'
        def handler(req):
            if req.url.path.endswith('/rpc/sales_coverage_snapshot'):
                return httpx.Response(404,json={'code':'PGRST202'})
            if req.url.path.endswith('/inventory_products_operational'):
                return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/suppliers'):
                return httpx.Response(200,json=[S],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/sales') and req.url.params.get('order')=='sold_on.desc,id.desc':
                return httpx.Response(200,json=[{'id':sale_id,'product_id':uid,'sold_on':'2026-12-27'}],headers={'content-range':'0-0/1'})
            return httpx.Response(200,json=[],headers={'content-range':'*/0'})
        async with httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(handler)) as client:
            request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(client=client)))
            with patch('backend.analytics.datetime') as clock:
                clock.now.return_value=datetime(2026,12,27,12,tzinfo=timezone.utc)
                page=await fetch(request,{},SimpleNamespace(role='staf'),30,14,1,0)
        demand=page['items'][0]['demand']
        self.assertEqual(demand['last_recorded_sale_all_history'],'2026-12-27')
        self.assertEqual(demand['days_since_last_recorded_sale'],0)
        self.assertEqual(demand['last_sale_all_history_status'],'known')
        self.assertIsNone(demand['last_recorded_sale_in_window'])

    async def test_duplicate_ids_fail_closed(self):
        uid='00000000-0000-4000-8000-000000000001'
        def handler(req): return httpx.Response(200,json=[{'id':uid},{'id':uid}],headers={'content-range':'0-1/2'})
        async with httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(handler)) as client:
            request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(client=client)))
            with self.assertRaises(HTTPException): await read_bounded(request,{},'sales',{})
    async def test_inconsistent_page_ranges_fail(self):
        uid='00000000-0000-4000-8000-000000000001'
        def handler(req): return httpx.Response(200,json=[{'id':uid}],headers={'content-range':'2-2/3'})
        async with httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(handler)) as client:
            request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(client=client)))
            with self.assertRaises(HTTPException): await read_bounded(request,{},'sales',{})

if __name__=='__main__': unittest.main()
