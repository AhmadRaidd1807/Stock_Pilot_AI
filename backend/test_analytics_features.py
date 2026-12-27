"""Forecast/expiry/revenue tests with deterministic or mocked data."""
import json, os, unittest
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from unittest.mock import patch
from uuid import UUID
import httpx
from fastapi.testclient import TestClient
from backend.analytics_forecast import rolling_backtest
from backend.main import app
from backend.security import Profile, current_profile, caller_headers
from backend.test_analytics import ID, SUP, P, S

class ForecastTest(unittest.TestCase):
    def test_no_backtest_without_verified_and_minimum_history(self):
        self.assertEqual(rolling_backtest([1]*90,False)['status'],'insufficient_data')
        self.assertEqual(rolling_backtest([1]*16,True)['status'],'insufficient_data')
    def test_rolling_backtest_zero_wape_and_known_metrics(self):
        zero=rolling_backtest([0]*17,True)
        self.assertEqual(zero['mae'],'0.00'); self.assertIsNone(zero['wape'])
        actual=rolling_backtest([1]*14+[2,3,4],True)
        errors=[Decimal(1)-2,Decimal(16)/15-3,Decimal(19)/16-4]
        self.assertEqual(actual['mae'],str((sum(map(abs,errors))/3).quantize(Decimal('0.01'))))
        self.assertEqual(actual['samples'],3)

class AnalyticsFeaturesTest(unittest.TestCase):
    def setUp(self):
        self.role='owner'; self.calls=[]; self.mode='revenue'
        app.dependency_overrides[current_profile]=lambda:Profile(id=ID,role=self.role,full_name='QA',created_at='')
        app.dependency_overrides[caller_headers]=lambda:{'Authorization':'Bearer fixture','apikey':'fixture'}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ,SUPABASE_URL='https://fixture.invalid',SUPABASE_ANON_KEY='fixture',STOCKPILOT_TRUSTED_COVERAGE_ENABLED='false'))
        self.client=self.enterContext(TestClient(app))
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(self.upstream))
    def upstream(self,req):
        self.calls.append(req)
        if req.url.path.endswith('/rpc/manager_sales_financials'):
            ids=json.loads(req.content)['p_ids']
            return httpx.Response(200,json=[{'sale_id':i,'unit_price':'0.10'} for i in reversed(ids)])
        if req.url.path.endswith('/rpc/manager_product_financials'):
            return httpx.Response(200,json=[{'product_id':ID,'buy_price':'1.25'}])
        if req.url.path.endswith('/inventory_products_operational'):
            return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':'0-0/1'})
        if req.url.path.endswith('/suppliers'): return httpx.Response(200,json=[S],headers={'content-range':'0-0/1'})
        if req.url.path.endswith('/product_batches'):
            today=datetime.now(timezone(timedelta(hours=7))).date()
            entries=[{'id':str(UUID(int=i+10)),'product_id':ID,'batch_code':str(i),'expiry_date':(today+timedelta(days=offset)).isoformat(),'qty':qty} for i,(offset,qty) in enumerate([(-1,2),(0,3),(8,4),(20,5),(50,6),(-1,0)])]
            return httpx.Response(200,json=entries,headers={'content-range':'0-5/6'})
        if req.url.path.endswith('/sales') and self.mode=='revenue':
            today=datetime.now(timezone(timedelta(hours=7))).date()-timedelta(days=1)
            rows=[{'id':str(UUID(int=i+100)),'product_id':ID,'qty':3,'sold_on':today.isoformat()} for i in range(101)]
            return httpx.Response(200,json=rows,headers={'content-range':'0-100/101'})
        return httpx.Response(200,json=[],headers={'content-range':'*/0'})
    def test_revenue_batches_and_staff_denial(self):
        response=self.client.get('/api/v1/analytics/revenue?days=7')
        self.assertEqual(response.status_code,200); self.assertEqual(response.json()['total'],'30.30')
        self.assertEqual(response.json()['recorded_transactions'],101)
        rpc=[r for r in self.calls if r.url.path.endswith('/rpc/manager_sales_financials')]
        self.assertEqual([len(json.loads(r.content)['p_ids']) for r in rpc],[100,1])
        self.assertTrue(all('unit_price' not in r.url.params.get('select','') for r in self.calls))
        self.role='staf'; self.calls.clear()
        self.assertEqual(self.client.get('/api/v1/analytics/revenue').status_code,403)
        self.assertFalse(self.calls)
    def test_procurement_partial_receiving_and_authorization(self):
        po=str(UUID(int=300)); line=str(UUID(int=301)); receipt=str(UUID(int=302))
        def upstream(req):
            self.calls.append(req)
            if req.url.path.endswith('/purchase_orders'):
                return httpx.Response(200,json=[{'id':po,'supplier_id':SUP,'status':'approved','fulfillment':'partially_received','created_at':'2026-01-01T00:00:00Z','ordered_at':'2026-01-02T00:00:00Z'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/purchase_order_items'):
                return httpx.Response(200,json=[{'id':line,'po_id':po,'product_id':ID,'qty':10,'unit_cost':'2.25'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/po_receipts'):
                return httpx.Response(200,json=[{'id':receipt,'item_id':line,'qty':4,'created_at':'2026-01-03T00:00:00Z'}],headers={'content-range':'0-0/1'})
            return httpx.Response(404,json={'code':'PGRST202'})
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(upstream))
        result=self.client.get('/api/v1/analytics/procurement').json()
        self.assertEqual(result['statuses']['approved_partially_received'],1)
        self.assertEqual(result['products'][0]['ordered_remaining_qty'],6)
        self.assertEqual(result['products'][0]['received_qty'],4)
        self.assertEqual(result['outstanding_approved_value'],'13.50')
        self.role='staf'; self.calls.clear()
        self.assertEqual(self.client.get('/api/v1/analytics/procurement').status_code,403)
        self.assertFalse(self.calls)

    def test_custom_product_and_revenue_ranges(self):
        today=datetime.now(timezone(timedelta(hours=7))).date()
        end=today-timedelta(days=2); start=end-timedelta(days=3)
        self.mode='expiry'
        response=self.client.get('/api/v1/analytics/products',params={'start':str(start),'end':str(end)})
        self.assertEqual(response.status_code,200)
        item=response.json()['items'][0]
        self.assertEqual((item['period_start'],item['period_end']),(str(start),str(end)))
        self.assertEqual(len(item['demand']['daily_recorded']),4)
        self.assertIsNone(item['forecast']['daily'])
        self.assertEqual(item['forecast']['baseline_comparison'],[])
        sale_filter=next(req.url.params['and'] for req in self.calls if 'and' in req.url.params and req.url.path.endswith('/sales'))
        self.assertEqual(sale_filter,f'(sold_on.gte.{start},sold_on.lte.{end})')
        response=self.client.get('/api/v1/analytics/revenue',params={'start':str(start),'end':str(today)})
        self.assertEqual(response.status_code,200)
        self.assertEqual(response.json()['end'],str(today))
        self.assertIn('Hari Jakarta saat ini masih berjalan.',response.json()['warnings'])

    def test_invalid_dates_rejected_before_database(self):
        today=datetime.now(timezone(timedelta(hours=7))).date()
        cases=[{'start':'bad','end':str(today)}, {'start':str(today)},
               {'start':str(today),'end':str(today-timedelta(days=1))},
               {'start':str(today-timedelta(days=91)),'end':str(today-timedelta(days=1))}]
        for params in cases:
            self.assertEqual(self.client.get('/api/v1/analytics/products',params=params).status_code,422)
        self.assertEqual(self.client.get('/api/v1/analytics/products',params={'start':str(today),'end':str(today)}).status_code,422)
        self.assertEqual(self.client.get('/api/v1/analytics/procurement',params={'start':str(today),'end':str(today+timedelta(days=1))}).status_code,422)
        self.assertFalse(self.calls)

    def test_custom_procurement_cohort_jakarta_and_empty(self):
        start='2026-01-08'; end='2026-01-10'
        response=self.client.get('/api/v1/analytics/procurement',params={'start':start,'end':end})
        self.assertEqual(response.status_code,200)
        self.assertEqual((response.json()['created_from'],response.json()['created_through']),(start,end))
        self.assertEqual(response.json()['suppliers'],[])
        self.assertEqual(self.calls[0].url.params['and'],'(created_at.gte.2026-01-08T00:00:00+07:00,created_at.lt.2026-01-11T00:00:00+07:00)')

    def test_dashboard_reuses_summary_and_role_scopes_procurement(self):
        fixture={'sku':3,'low':1,'empty':1,'value':'100','expiry_days':30,'expiring':2,'expired':1,
                 'units':2,'revenue':'50','attention':[],'activities':[],'trend':[]}
        def upstream(req):
            self.calls.append(req)
            if req.url.path.endswith('/inventory_summary'):
                self.assertEqual(json.loads(req.content)['p_days'],14)
                return httpx.Response(200,json=fixture)
            self.assertTrue(req.url.path.endswith('/purchase_orders'))
            return httpx.Response(200,json=[{'id':ID}],headers={'content-range':'0-0/2'})
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(upstream))
        results=self.client.get('/api/v1/analytics/dashboard?days=14').json()
        self.assertEqual(results.pop('procurement_attention'),2)
        self.assertEqual(results,self.client.get('/api/v1/dashboard/summary?days=14').json())
        self.role='staf'; self.calls.clear()
        results=self.client.get('/api/v1/analytics/dashboard?days=14').json()
        self.assertIsNone(results['revenue'])
        self.assertIsNone(results['value'])
        self.assertNotIn('procurement_attention',results)
        self.assertEqual(len(self.calls),1)

    def test_operational_only_projection_skips_manager_financial_rpc(self):
        response=self.client.get('/api/v1/analytics/report-data/products?financial=false')
        self.assertEqual(response.status_code,200)
        self.assertNotIn('buy_price',response.json()['items'][0])
        self.assertFalse(any('manager_product_financials' in req.url.path for req in self.calls))

    def test_expiry_ignores_empty_and_financial_not_given_to_staff(self):
        self.mode='expiry'; self.role='staf'
        response=self.client.get('/api/v1/analytics/products')
        self.assertEqual(response.status_code,200)
        expiry=response.json()['items'][0]['expiry']
        self.assertEqual([expiry[k] for k in ('expired_qty','within_7_qty','within_14_qty','within_30_qty')],[2,3,4,5])
        self.assertEqual(len(expiry['batches']),5)
        self.assertNotIn('current_cost_value_at_risk',expiry)
        self.assertFalse(any('manager_' in call.url.path for call in self.calls))
        self.role='admin'; self.calls.clear()
        result=self.client.get('/api/v1/analytics/products').json()['items'][0]['expiry']
        self.assertEqual(result['current_cost_value_at_risk'],'17.50')

class LeadTimeTest(unittest.TestCase):
    def test_completeness_partial_and_invalid_receipts(self):
        from backend.analytics import observed_supplier_lead_times
        now=datetime.fromisoformat('2026-02-01T00:00:00Z')
        orders=[{'id':id,'supplier_id':SUP,'fulfillment':state,
                 'created_at':'2026-01-01T00:00:00Z','ordered_at':'2026-01-01T12:00:00Z'}
                for id,state in [('A','received'),('B','partially_received'),('C','received'),('D','received')]]
        items={id:{'id':id,'po_id':po,'qty':5} for id,po in [('A1','A'),('A2','A'),('B1','B'),('C1','C'),('D1','D')]}
        receipts=[{'item_id':id,'qty':qty,'created_at':stamp} for id,qty,stamp in [
            ('A1',5,'2026-01-02T12:00:00Z'),('A2',5,'2026-01-04T12:00:00Z'),
            ('B1',2,'2026-01-03T12:00:00Z'),('C1',5,None),('D1',5,'2025-12-31T12:00:00Z')]]
        result=observed_supplier_lead_times(orders,items,list(reversed(receipts)),now)[SUP]
        self.assertEqual(result['first'],{'count':2,'average_days':'1.50','median_days':'1.50','reason':None})
        self.assertEqual(result['complete'],{'count':1,'average_days':'3.00','median_days':'3.00','reason':None})
        self.assertEqual(result['partially_received_orders'],1)
        self.assertEqual(result['incomplete_timestamps'],2)
        result=observed_supplier_lead_times(orders[2:],items,receipts[-2:],now)[SUP]
        self.assertEqual(result['complete']['reason'],'no_valid_samples')
        self.assertIsNone(result['complete']['average_days'])


class RecommendationRankingTest(unittest.IsolatedAsyncioTestCase):
    def item(self, ident, name, stock, qty):
        return {'product_id':str(UUID(int=ident)),'name':name,'data_quality':'valid_history',
            'inventory':{'stock':stock,'min_stock':2},'expiry':{'expired_qty':0,'within_7_qty':0,'within_14_qty':0,'within_30_qty':0},
            'risk':{'category':'high','score':70},'quality_details':{'forecast_eligible':True,'recommendation_eligible':True},
            'procurement':{'recommended_quantity':qty}}
    async def test_ranking_and_filter_apply_before_pagination(self):
        from backend.analytics import recommendations
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        values=[self.item(1,'B',8,2),self.item(2,'A',1,4),self.item(3,'C',3,None)]
        fake=AsyncMock(side_effect=[{'items':values[:1],'has_more':True},{'items':values[1:],'has_more':False}])
        with patch('backend.analytics.fetch',fake):
            result=await recommendations(None,SimpleNamespace(role='admin'),{},days=30,horizon=14,limit=1,offset=1,
                q='',category=None,supplier_id=None,stock_status=None,expiry_risk=None,forecast_eligible=None,
                recommendation_eligible=None,risk=None,quality=None,sort='stock')
        self.assertEqual(result['total'],2); self.assertEqual(result['held_count'],1)
        self.assertEqual(result['items'][0]['name'],'B')
        self.assertFalse(result['has_more'])
    async def test_catalog_cap_fails_instead_of_truncating(self):
        from backend.analytics import recommendations
        from fastapi import HTTPException
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        pages=[{'items':[self.item(page*50+i+1,'x',1,1) for i in range(50)],'has_more':True} for page in range(5)]
        with patch('backend.analytics.fetch',AsyncMock(side_effect=pages)):
            with self.assertRaises(HTTPException) as error:
                await recommendations(None,SimpleNamespace(role='owner'),{},days=30,horizon=14,limit=25,offset=0,
                    q='',category=None,supplier_id=None,stock_status=None,expiry_risk=None,forecast_eligible=None,
                    recommendation_eligible=None,risk=None,quality=None,sort='name')
        self.assertEqual(error.exception.status_code,422)

class AnalyticsSummaryTest(unittest.IsolatedAsyncioTestCase):
    async def test_staff_summary_has_no_financial_value(self):
        from backend.analytics import analytics_summary
        from types import SimpleNamespace
        from unittest.mock import AsyncMock
        item={'product_id':ID,'inventory':{'stock':0,'min_stock':2},
              'expiry':{'expired_qty':2,'within_7_qty':0,'within_14_qty':0,'within_30_qty':0},
              'quality_details':{'recording_coverage':'coverage_unverified'}}
        with patch('backend.analytics.fetch',AsyncMock(return_value={'items':[item],'has_more':False})):
            result=await analytics_summary(None,SimpleNamespace(role='staf'),{},days=30)
        self.assertEqual(result['out_of_stock'],1)
        self.assertEqual(result['unverified_history'],1)
        self.assertNotIn('inventory_value_current_cost',result)

if __name__=='__main__': unittest.main()
