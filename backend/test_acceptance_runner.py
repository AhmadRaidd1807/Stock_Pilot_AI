"""Acceptance runner isolation and result classification tests; no network."""
import contextlib
import importlib.util
import io
import sys
from pathlib import Path
import unittest
from unittest.mock import patch

DIRECTORY = Path(__file__).resolve().parent.parent / 'supabase/tests'
sys.path.insert(0, str(DIRECTORY))
spec = importlib.util.spec_from_file_location('acceptance_runner', DIRECTORY / 'phase_4a0_acceptance_runner.py')
runner = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runner)


class AcceptanceRunnerTest(unittest.TestCase):
    def setUp(self):
        self.runner = runner.Runner('https://sample.supabase.co', 'public', 'http://localhost:8000/api/v1')
        self.output = self.enterContext(contextlib.redirect_stdout(io.StringIO()))

    def test_url_and_key_guards(self):
        self.assertTrue(runner.safe_supabase_url('https://sample.supabase.co'))
        self.assertFalse(runner.safe_supabase_url('https://sample.supabase.co.evil.invalid'))
        self.assertFalse(runner.safe_api_url('http://evil.invalid/api/v1'))
        self.assertFalse(runner.safe_public_key('sb_secret_123'))
        self.assertTrue(runner.safe_public_key('sb_publishable_123'))

    def test_unauthenticated_401_and_invalid_token_are_distinct(self):
        r = self.runner
        predicate = lambda s, d: s == 401
        r.check('expired session', 'staf', 'denied', (401, {'code':'PGRST301'}), predicate)
        r.check('missing session', 'anon', '401', (401, {'detail':'Sesi diperlukan.'}), predicate, allow_401=True)
        self.assertEqual([x[3] for x in r.results], ['BLOCKED', 'PASS'])

    def test_post_allowlist_and_secrets_never_printed(self):
        with self.assertRaises(ValueError):
            self.runner.request('secret-token', '/rest/v1/rpc/save_manual_po', payload={'password':'secret'})
        self.runner.check('test', 'staf', 'blocked', (401, {'code':'PGRST301', 'message':'secret-token'}), lambda s,d: False)
        self.assertNotIn('secret-token', self.output.getvalue())

    def test_negative_rls_requires_manager_controls(self):
        r=self.runner
        r.fixtures['purchase_orders']='00000000-0000-4000-8000-000000000001'
        r.tokens={'owner':'owner', 'admin':'admin', 'staf':'staff'}
        def request(token,path,params=None,payload=None,api=False):
            if token == 'owner': return 200, [{'id':r.fixtures['purchase_orders']}]
            return 200, []
        with patch.object(r,'request',side_effect=request): r.restricted()
        outcome=[row for row in r.results if row[0]=='Resource purchase_orders']
        self.assertEqual([row[3] for row in outcome], ['PASS','BLOCKED','BLOCKED','BLOCKED'])

    def test_error_response_with_financial_key_is_failure(self):
        self.runner.check('error','staf','safe',(403,{'buy_price':'SECRET'}),lambda s,d:True)
        self.assertEqual(self.runner.results[-1][3], 'FAIL')
        self.assertNotIn('SECRET', self.output.getvalue())

    def test_resource_id_validation(self):
        good='00000000-0000-4000-8000-000000000001'
        self.assertEqual(runner.fixture_id('sales', good),good)
        self.assertIsNone(runner.fixture_id('sales','bad'))
        for value in (1,'1','0001'):
            self.assertEqual(runner.fixture_id('audit_logs',value),'1')
        self.assertEqual(runner.fixture_id('audit_logs','-1'),'-1')
        for invalid in (True,1.5,'1.2','1 OR true','',None,'9223372036854775808'):
            self.assertIsNone(runner.fixture_id('audit_logs',invalid))

    def test_anonymous_key_modes(self):
        import base64
        def jwt(claims):
            part=base64.urlsafe_b64encode(__import__('json').dumps(claims).encode()).decode().rstrip('=')
            return 'header.'+part+'.signature'
        anon=jwt({'role':'anon'})
        self.assertEqual(runner.anonymous_token(anon),anon)
        self.assertIsNone(runner.anonymous_token('sb_publishable_key'))
        self.assertEqual(runner.anonymous_token('sb_publishable_key',anon),anon)
        for bad in (jwt({'role':'authenticated','sub':'x'}),jwt({'role':'service_role'}),'bad'):
            with self.assertRaises(ValueError): runner.anonymous_token('sb_publishable_key',bad)

    def test_anonymous_headers_use_appropriate_credential(self):
        import base64
        claims=base64.urlsafe_b64encode(b'{"role":"anon"}').decode().rstrip('=')
        legacy='header.'+claims+'.signature'
        for key, expected in (('sb_publishable_key',None),(legacy,legacy)):
            instance=runner.Runner('https://sample.supabase.co',key,'http://localhost:8000/api/v1')
            with patch.object(runner,'call',return_value=(401,{'code':'42501'})) as call_mock:
                instance.request(instance.anon_token,'/rest/v1/rpc/manager_product_financials',payload={'p_ids':[]})
            self.assertEqual(call_mock.call_args.args[2],expected)

    def test_all_missing_financial_checks_counted_individually(self):
        r=self.runner
        with patch.object(r,'request',side_effect=AssertionError('no request expected')):
            r.financial('staf','token')
        r.finish()
        relevant=[row for row in r.results if row[1]=='staf' and (row[0].startswith('products ') or row[0].startswith('sales '))]
        self.assertEqual(len(relevant),8)
        self.assertTrue(all(row[3]=='BLOCKED' for row in relevant))

    def test_anonymous_probe_failure_is_not_a_pass(self):
        self.assertEqual(runner.anonymous_probe_state(401, {'code':'PGRST301'}),'BLOCKED')
        self.assertEqual(runner.anonymous_probe_state(401, {'code':'42501'}),'PASS')
        self.assertEqual(runner.anonymous_probe_state(200, []),'FAIL')
        self.assertEqual(runner.anonymous_probe_state(0, None),'BLOCKED')

    def test_exact_dashboard_contract(self):
        data={'sku':1,'low':0,'empty':0,'expiry_days':30,'expiring':0,'expired':0,'units':0,
              'value':None,'revenue':None,'attention':[],'activities':[],'trend':[]}
        self.assertTrue(runner.dashboard_contract('staf',200,data))
        self.assertFalse(runner.dashboard_contract('staf',200,{**data,'total_cost':'secret'}))
        self.assertFalse(runner.dashboard_contract('staf',200,{**data,'value':'0'}))
        self.assertFalse(runner.dashboard_contract('staf',200,{**data,'trend':[{'day':'x','masuk':0,'keluar':0,'terjual':0,'buy_price':1}]}))
        self.assertTrue(runner.dashboard_contract('owner',200,{**data,'value':'0','revenue':'0'}))

    def test_missing_checks_have_stable_accounting(self):
        r=self.runner
        r.finish()
        self.assertEqual(len(r.results),len(runner.planned_checks()))
        self.assertTrue(all(item[3]=='BLOCKED' for item in r.results))
        second=runner.Runner('https://sample.supabase.co','public','http://localhost:8000/api/v1')
        second.record('Fixture produk','owner','fixture','PASS','ok')
        second.finish()
        self.assertEqual(len(second.results),len(r.results))
        self.assertEqual(sum(row[3]=='PASS' for row in second.results),1)

    def test_independent_qa_fixtures_and_bigint_audit(self):
        r=self.runner
        r.tokens={'owner':'owner'}
        first='00000000-0000-4000-8000-000000000001'
        batch='00000000-0000-4000-8000-000000000002'
        item='00000000-0000-4000-8000-000000000003'
        requests=[]
        def fake(token,path,params=None,payload=None,api=False):
            requests.append((path,params))
            table=path.rsplit('/',1)[-1]
            if table=='products':
                sku=params['sku'][3:]
                return 200,[{'id':batch if sku=='QA-P3-001' else first,'sku':sku}]
            if table in ('sales','product_batches','stock_movements'):
                return 200,[{'id':item,'product_id':params['product_id'][3:]}]
            if table=='audit_logs': return 200,[{'id':90}]
            return 200,[{'id':item}]
        inputs=[item,item,item,item,'90']
        with patch.object(r,'request',side_effect=fake), patch('builtins.input',side_effect=inputs): r.discover()
        self.assertEqual(r.fixtures['products'],first)
        self.assertEqual(r.fixtures['batch_product'],batch)
        self.assertEqual(r.fixtures['audit_logs'],'90')
        expected={'sales':first,'stock_movements':first,'product_batches':batch}
        for path,params in requests:
            table=path.rsplit('/',1)[-1]
            if table in expected: self.assertEqual(params['product_id'],'eq.'+expected[table])
        self.assertTrue(all(row[3]=='PASS' for row in r.results))

    def test_missing_fixture_does_not_select_arbitrary_business_data(self):
        r=self.runner
        r.tokens={'owner':'owner'}
        calls=[]
        def fake(token,path,params=None,payload=None,api=False):
            calls.append((path,params)); return 200,[]
        with patch.object(r,'request',side_effect=fake), patch('builtins.input',return_value=''):
            r.discover()
        self.assertTrue(all(path.endswith('/products') for path,_ in calls))
        self.assertTrue(all('sku' in params for _,params in calls))

    def test_diagnostics_never_print_body(self):
        self.assertIn('PGRST301',runner.diagnostic(401,{'code':'PGRST301','message':'secret-token'}))
        self.assertNotIn('secret-token',runner.diagnostic(401,{'code':'PGRST301','message':'secret-token'}))
        self.assertEqual(runner.diagnostic(0,None),'network error')

if __name__ == '__main__': unittest.main()
