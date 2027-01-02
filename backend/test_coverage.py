"""Coverage snapshot and endpoint tests; no real PostgreSQL calls."""
from datetime import date, timedelta
import os
import unittest
from unittest.mock import patch
from uuid import uuid4
import httpx
from fastapi.testclient import TestClient
from backend.coverage import validate_snapshot,evaluate
from backend.analytics_engine import calculate
from backend.main import app
from backend.security import Profile,caller_headers,current_profile
from backend.test_analytics import P,S,INCOMING,ID

class SnapshotTest(unittest.TestCase):
    def setUp(self):
        self.end=date(2026,12,26); self.start=self.end-timedelta(days=29)
        self.data={'scope':'single_store_all_channels','start':self.start.isoformat(),'end':self.end.isoformat(),
          'products':[{'id':ID,'created_at':P['created_at']}],
          'coverage':[{'date':(self.start+timedelta(days=i)).isoformat(),'status':'confirmed','revision':1,'sales_revision':0} for i in range(30)],'sales':[]}
    def test_fully_covered_and_gap_invalidated_revoked(self):
        coverage,sales,created=validate_snapshot(self.data,[ID],self.start,self.end)
        self.assertTrue(evaluate(coverage,P,self.start,self.end)['verified'])
        for status in ('invalidated','revoked','unverified'):
            self.data['coverage'][0]['status']=status
            self.data['coverage'][0]['revision']=2 if status!='unverified' else 0
            self.data['coverage'][0]['sales_revision']=1 if status=='invalidated' else 0
            coverage,_,_=validate_snapshot(self.data,[ID],self.start,self.end)
            result=evaluate(coverage,P,self.start,self.end)
            self.assertFalse(result['verified']); self.assertEqual(result['coverage_gap_count'],1)
        self.data['coverage'].pop()
        coverage,_,_=validate_snapshot(self.data,[ID],self.start,self.end)
        self.assertFalse(evaluate(coverage,P,self.start,self.end)['verified'])
    def test_missing_coverage_row_and_revision_evidence(self):
        self.data['coverage'].pop()
        coverage,_,_=validate_snapshot(self.data,[ID],self.start,self.end)
        evidence=evaluate(coverage,P,self.start,self.end)
        self.assertEqual(evidence['coverage_gap_count'],1)
        self.assertFalse(evidence['coverage_evidence'][-1]['present'])
        self.assertEqual(evidence['coverage_evidence'][0]['revision'],1)
    def test_invalid_scope_ids_and_revision_relationships(self):
        self.data['scope']='unknown'
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID],self.start,self.end)
        self.data['scope']='single_store_all_channels'
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID,ID],self.start,self.end)
        self.data['coverage'][0]['sales_revision']=2
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID],self.start,self.end)

    def test_new_product_19_complete_days_and_creation_day_excluded(self):
        product={**P,'created_at':'2026-12-07T00:00:00Z'}
        sales=[{'sold_on':'2026-12-07','qty':100},{'sold_on':'2026-12-08','qty':19},
               {'sold_on':'2026-12-09','qty':19},{'sold_on':'2026-12-10','qty':19}]
        result=calculate(product,sales,S,INCOMING,self.end,30,7,coverage_verified=True,reference_date=self.end+timedelta(days=1))
        self.assertEqual(result['quality_details']['observed_days'],19)
        self.assertTrue(result['quality_details']['forecast_eligible'])
        self.assertEqual(result['forecast']['daily'],'3.00')
        self.assertEqual(result['demand']['recorded_total'],157)
        self.assertEqual(result['demand']['observed_total_in_effective_window'],57)
    def test_verified_zero_never_means_no_reorder(self):
        result=calculate(P,[],S,INCOMING,self.end,30,7,coverage_verified=True)
        self.assertTrue(result['quality_details']['verified_zero_sales'])
        self.assertEqual(result['forecast']['daily'],'0.00')
        self.assertFalse(result['quality_details']['recommendation_eligible'])
        self.assertIsNone(result['procurement']['recommended_quantity'])
        self.assertEqual(result['quality_details']['historical_stock_availability'],'unknown')
    def test_snapshot_rejects_duplicates_prices_and_bad_versions(self):
        original=self.data['coverage'][0]
        self.data['coverage'].append(original)
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID],self.start,self.end)
        self.data['coverage'].pop(); self.data['coverage'][0]={**original,'revision':True}
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID],self.start,self.end)
        self.data['coverage'][0]=original
        self.data['sales']=[{'product_id':ID,'sold_on':self.start.isoformat(),'qty':1,'unit_price':5}]
        with self.assertRaises(ValueError): validate_snapshot(self.data,[ID],self.start,self.end)

class CoverageApiTest(unittest.TestCase):
    def setUp(self):
        self.role='staf'; self.code=None; self.calls=[]
        app.dependency_overrides[current_profile]=lambda:Profile(id=ID,role=self.role,full_name='QA',created_at='')
        app.dependency_overrides[caller_headers]=lambda:{'Authorization':'Bearer fixture','apikey':'fixture'}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ,SUPABASE_URL='https://fixture.invalid',SUPABASE_ANON_KEY='fixture',STOCKPILOT_TRUSTED_COVERAGE_ENABLED='true'))
        self.client=self.enterContext(TestClient(app))
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(self.upstream))
    def upstream(self,req):
        self.calls.append(req)
        if self.code: return httpx.Response(409,json={'code':self.code,'message':'sensitive should not be returned'})
        if req.method=='GET': return httpx.Response(200,json=[])
        return httpx.Response(200,json={'business_date':'2026-12-26','status':'confirmed','revision':1,'sales_revision':0})
    def test_staff_read_sanitized_cannot_confirm_or_read_history(self):
        with patch('backend.analytics.valid_coverage_date'):
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26').status_code,403)
            body={'expected_revision':0,'expected_sales_revision':0,'expected_count':0,'expected_quantity':0,'acknowledged':True,'note':'reconciled'}
            self.assertEqual(self.client.post('/api/v1/analytics/coverage/2026-12-26/confirm',json=body).status_code,403)
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26/history').status_code,403)
    def test_manager_stale_conflict_is_sanitized(self):
        self.role='owner'; self.code='40001'
        with patch('backend.analytics.valid_coverage_date'):
            response=self.client.post('/api/v1/analytics/coverage/2026-12-26/confirm',json={'expected_revision':0,'expected_sales_revision':0,'expected_count':0,'expected_quantity':0,'acknowledged':True,'note':'reconciled'})
        self.assertEqual(response.status_code,409)
        self.assertNotIn('sensitive',response.text)
    def test_snapshot_api_verified_and_mismatch_fail_closed(self):
        import json
        from datetime import datetime, timezone
        self.role='admin'
        def upstream(req):
            self.calls.append(req)
            if req.url.path.endswith('/inventory_products_operational'):
                return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/rpc/manager_product_financials'):
                return httpx.Response(200,json=[{'product_id':ID,'buy_price':'1.00'}])
            if req.url.path.endswith('/po_outstanding'):
                return httpx.Response(200,json=[],headers={'content-range':'*/0'})
            if req.url.path.endswith('/rpc/sales_coverage_snapshot'):
                body=json.loads(req.content); start=date.fromisoformat(body['p_start']); end=date.fromisoformat(body['p_end'])
                created='2021-01-01T00:00:00Z' if self.code=='mismatch' else P['created_at']
                return httpx.Response(200,json={'scope':'single_store_all_channels','start':body['p_start'],'end':body['p_end'],'products':[{'id':ID,'created_at':created}],
                   'coverage':[{'date':(start+timedelta(days=i)).isoformat(),'status':'confirmed','revision':1,'sales_revision':0} for i in range((end-start).days+1)],
                   'sales':[{'product_id':ID,'sold_on':(start+timedelta(days=i)).isoformat(),'qty':2} for i in (1,2,3)]})
            if req.url.path.endswith('/product_batches'): return httpx.Response(200,json=[],headers={'content-range':'*/0'})
            if req.url.path.endswith('/suppliers'): return httpx.Response(200,json=[S],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/sales'): return httpx.Response(200,json=[],headers={'content-range':'*/0'})
            return httpx.Response(404,json={'code':'PGRST202'})
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(upstream))
        response=self.client.get('/api/v1/analytics/products')
        self.assertEqual(response.status_code,200)
        item=response.json()['items'][0]
        self.assertTrue(item['quality_details']['forecast_eligible'])
        self.assertEqual(item['quality_details']['coverage_ratio'],'1.0000')
        self.assertEqual(item['procurement']['inventory_value'],'4.00')
        self.assertTrue(all('unit_price' not in req.url.params.get('select','') for req in self.calls))
        self.code='mismatch'
        self.assertEqual(self.client.get('/api/v1/analytics/products').status_code,502)

    def test_stale_evidence_and_lock_conflicts_are_sanitized(self):
        self.role='owner'
        body={'expected_revision':7,'expected_sales_revision':5,'expected_count':2,'expected_quantity':9,'acknowledged':True,'note':'reconciled'}
        with patch('backend.analytics.valid_coverage_date'):
            for code in ('40001','55P03'):
                self.code=code
                response=self.client.post('/api/v1/analytics/coverage/2026-12-26/confirm',json=body)
                self.assertEqual(response.status_code,409)
                self.assertNotIn('sensitive',response.text)
        import json
        request=json.loads(self.calls[-1].content)
        self.assertEqual(request['p_expected_revision'],7)
        self.assertEqual(request['p_expected_sales_revision'],5)
        self.assertEqual(request['p_expected_count'],2)
        self.assertEqual(request['p_expected_quantity'],9)

    def test_feature_gate_disabled_blocks_manager_mutation_and_reconciliation(self):
        self.role='owner'
        body={'expected_revision':0,'expected_sales_revision':0,'expected_count':0,'expected_quantity':0,'acknowledged':True,'note':'reconciled'}
        with patch.dict(os.environ,{'STOCKPILOT_TRUSTED_COVERAGE_ENABLED':'false'}), patch('backend.analytics.valid_coverage_date'):
            self.assertEqual(self.client.post('/api/v1/analytics/coverage/2026-12-26/confirm?enable=true',json=body).status_code,503)
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26/reconciliation').status_code,503)
        self.assertFalse(self.calls)

    def test_unexpected_snapshot_error_does_not_fallback(self):
        self.role='admin'
        def broken(req):
            self.calls.append(req)
            if req.url.path.endswith('/inventory_products_operational'):
                return httpx.Response(200,json=[{k:v for k,v in P.items() if k!='buy_price'}],headers={'content-range':'0-0/1'})
            if req.url.path.endswith('/rpc/manager_product_financials'):
                return httpx.Response(200,json=[{'product_id':ID,'buy_price':'1.00'}])
            if req.url.path.endswith('/po_outstanding'):
                return httpx.Response(200,json=[],headers={'content-range':'*/0'})
            if req.url.path.endswith('/rpc/sales_coverage_snapshot'):
                return httpx.Response(403,json={'code':'42501'})
            raise AssertionError('unexpected fallback')
        app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(broken))
        self.assertEqual(self.client.get('/api/v1/analytics/products').status_code,403)
        self.assertEqual(len(self.calls),2)

    def test_reconciliation_contract_and_sensitive_field_rejection(self):
        import json
        self.role='admin'
        record={'id':ID,'product_id':ID,'qty':2,'sold_on':'2026-12-26','batch_id':None,'created_at':'2026-12-26T00:00:00+00:00'}
        payload={'business_date':'2026-12-26','scope':'single_store_all_channels','revision':0,'sales_revision':0,
                 'status':'unverified','recorded_count':1,'recorded_quantity':2,'sales':[record]}
        with patch('backend.analytics.valid_coverage_date'):
            app.state.client=httpx.AsyncClient(base_url='https://fixture.invalid',transport=httpx.MockTransport(lambda req:httpx.Response(200,json=payload)))
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26/reconciliation').status_code,200)
            payload['recorded_quantity']=3
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26/reconciliation').status_code,502)
            payload['recorded_quantity']=2
            payload['sales'][0]['unit_price']=12
            self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26/reconciliation').status_code,502)

    def test_missing_ack_and_anon_rejected(self):
        self.role='admin'
        with patch('backend.analytics.valid_coverage_date'):
            response=self.client.post('/api/v1/analytics/coverage/2026-12-26/confirm',json={'expected_revision':0,'expected_sales_revision':0,'expected_count':0,'expected_quantity':0,'acknowledged':False,'note':'x'})
        self.assertEqual(response.status_code,422)
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get('/api/v1/analytics/coverage/2026-12-26').status_code,401)

if __name__=='__main__': unittest.main()
