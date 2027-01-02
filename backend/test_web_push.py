"""HTTP/provider tests are mocked: never send to a production provider or database."""
import asyncio
import base64
import importlib.util
import json
import os
import socket
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch, MagicMock
import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, current_profile, caller_headers
from backend import web_push, push_worker
UID = '00000000-0000-4000-a000-000000000002'
SID = '00000000-0000-4000-a000-000000000003'
ENC = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
BODY = {'endpoint':'https://fcm.googleapis.com/fcm/send/test', 'keys':{'p256dh':ENC(b'\x04'+b'a'*64),'auth':ENC(b'b'*16)}}


class PushAPITest(unittest.TestCase):
    def setUp(self):
        self.calls, self.code = [], None
        app.dependency_overrides[current_profile] = lambda: Profile(id=UID,role='staf',full_name='QA',created_at='')
        app.dependency_overrides[caller_headers] = lambda: {'Authorization':'Bearer fixture','apikey':'public'}
        self.addCleanup(app.dependency_overrides.clear)
        self.client=TestClient(app); self.addCleanup(self.client.close)
        app.state.client=httpx.AsyncClient(base_url='https://db.invalid',transport=httpx.MockTransport(self.upstream))
        self.addCleanup(lambda: asyncio.run(app.state.client.aclose()))
        for target,value in [('backend.web_push.configuration', {'public':'public-fixture','private':'private-fixture','subject':'mailto:ops@example.com'}),
                             ('backend.web_push.verify_point',None)]:
            mock=patch(target,return_value=value);mock.start();self.addCleanup(mock.stop)

    def upstream(self,req):
        self.calls.append(json.loads(req.content))
        self.assertEqual(req.headers['Authorization'],'Bearer fixture')
        if self.code: return httpx.Response(400,json={'code':self.code})
        return httpx.Response(200,json={'id':SID})

    def test_registration_uses_caller_not_client_identity(self):
        r=self.client.post('/api/v1/push/subscribe',json=BODY)
        self.assertEqual(r.status_code,200)
        self.assertEqual(self.calls[-1]['p_action'],'subscribe')
        self.assertNotIn('user_id',self.calls[-1]['p_data'])
        self.assertEqual(self.client.post('/api/v1/push/subscribe',json=BODY|{'user_id':UID}).status_code,422)
        self.assertEqual(self.client.post('/api/v1/push/subscribe',json=BODY|{'role':'owner'}).status_code,422)

    def test_registration_idempotence_is_delegated_to_rpc(self):
        a=self.client.post('/api/v1/push/subscribe',json=BODY)
        b=self.client.post('/api/v1/push/subscribe',json=BODY)
        self.assertEqual(a.json(),b.json())
        self.assertEqual(len(self.calls),2)

    def test_invalid_subscription_rejected_before_database(self):
        for body in [BODY|{'endpoint':'http://127.0.0.1/private'}, BODY|{'keys':{'p256dh':'x','auth':'x'}}, BODY|{'device_name':'x'*101}]:
            self.assertEqual(self.client.post('/api/v1/push/subscribe',json=body).status_code,422)
        self.assertEqual(self.calls,[])

    def test_authentication_required_on_every_user_endpoint(self):
        app.dependency_overrides.clear()
        for method,path,body in [('get','/config',None),('get','/devices',None),('get','/preferences',None),
             ('patch','/preferences',{}),('post','/subscribe',BODY),('post','/unsubscribe',{'endpoint':BODY['endpoint']}),
             ('delete','/devices/'+SID,None),('post','/test',{'id':SID})]:
            kwargs={'json':body} if body is not None else {}
            self.assertEqual(self.client.request(method,'/api/v1/push'+path,**kwargs).status_code,401)
        self.assertEqual(self.calls,[])

    def test_ownership_role_and_rate_errors_are_sanitized(self):
        for code,status in [('42501',403),('PT404',404),('PT409',409),('PT429',429),('PGRST202',503)]:
            self.code=code
            r=self.client.post('/api/v1/push/test',json={'id':SID})
            self.assertEqual(r.status_code,status)
            self.assertNotIn(BODY['endpoint'],r.text)

    def test_preferences_cannot_expand_identity_or_audience(self):
        self.assertEqual(self.client.patch('/api/v1/push/preferences',json={'role':'owner'}).status_code,422)
        self.assertEqual(self.client.patch('/api/v1/push/preferences',json={'stock_alerts':False}).status_code,200)
        self.assertEqual(self.calls[-1],{'p_action':'update_preferences','p_data':{'stock_alerts':False}})

    def test_unsubscribe_and_delete_are_scoped_rpc_calls(self):
        self.assertEqual(self.client.post('/api/v1/push/unsubscribe',json={'endpoint':BODY['endpoint']}).status_code,200)
        self.assertEqual(self.calls[-1]['p_action'],'unsubscribe')
        self.client.delete('/api/v1/push/devices/'+SID)
        self.assertEqual(self.calls[-1],{'p_action':'delete','p_data':{'id':SID}})
        self.client.get('/api/v1/push/devices')
        self.assertEqual(self.calls[-1]['p_action'],'devices')

    def test_enabled_config_exposes_only_public_key_and_is_not_cached(self):
        response = self.client.get('/api/v1/push/config')
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {'enabled': True, 'public_key': 'public-fixture'})
        self.assertEqual(response.headers['Cache-Control'], 'private, no-store')
        self.assertNotIn('private-fixture', response.text)
        self.assertNotIn('ops@example.com', response.text)

    def test_disabled_push_exposes_no_private_configuration(self):
        with patch('backend.web_push.configuration',return_value=None):
            self.assertEqual(self.client.get('/api/v1/push/config').json(),{'enabled':False,'public_key':None})
            self.assertEqual(self.client.post('/api/v1/push/subscribe',json=BODY).status_code,503)
            self.assertEqual(self.client.post('/api/v1/push/test',json={'id':SID}).status_code,503)

    def test_dispatch_rejects_missing_wrong_short_or_user_token(self):
        with patch.dict(os.environ,{'PUSH_DISPATCH_SECRET':'s'*32}):
            for token in ['', 'Bearer fixture','Bearer '+'x'*32]:
                self.assertEqual(self.client.post('/api/v1/internal/push/dispatch',headers={'Authorization':token}).status_code,401)
        with patch.dict(os.environ,{'PUSH_DISPATCH_SECRET':'short'}):
            self.assertEqual(self.client.post('/api/v1/internal/push/dispatch',headers={'Authorization':'Bearer short'}).status_code,401)


class PushSecurityTest(unittest.TestCase):
    def test_provider_allowlist_and_ssrf(self):
        for value in ['http://fcm.googleapis.com/a','https://localhost/a','https://127.0.0.1/a','https://[::1]/a',
           'https://169.254.169.254/latest','https://fcm.googleapis.com.evil.test/a','https://evil@fcm.googleapis.com/a',
           'https://fcm.googleapis.com:443/a','https://fcm.googleapis.com/a#fragment','https://evil.notify.windows.com.evil/a',
           'https://fcm.googleapis.com/a\r\nX:bad']:
            with self.subTest(value=value), self.assertRaises(ValueError): web_push.endpoint_url(value)
        for host in web_push.HOSTS|{'wns2-par02p.notify.windows.com'}:
            self.assertEqual(web_push.endpoint_url('https://'+host+'/test'),'https://'+host+'/test')

    def test_private_dns_result_fails_closed(self):
        with patch('socket.getaddrinfo',return_value=[(socket.AF_INET,1,6,'',('127.0.0.1',443))]):
            with self.assertRaises(ValueError): web_push.endpoint_url(BODY['endpoint'],resolve=True)

    def test_base64_auth_validation(self):
        self.assertEqual(web_push.decoded(ENC(b'a'*16),16),b'a'*16)
        for value in ['#'*22,ENC(b'a'*15)]:
            with self.assertRaises(ValueError): web_push.decoded(value,16)

    def test_retry_backoff_and_terminal_limit(self):
        for status in [0,429,500,502,503]:
            self.assertEqual(push_worker.outcome(status,1,5)[0],'retry')
            self.assertEqual(push_worker.outcome(status,5,5)[0],'failed')
        self.assertGreater(push_worker.outcome(503,2,5)[2],push_worker.outcome(503,1,5)[2])
        self.assertEqual(push_worker.outcome(429,1,5,'600')[2],600)
        self.assertEqual(push_worker.outcome(429,1,5,'999999999')[2],86400)
        self.assertEqual(push_worker.outcome(429,1,5,'bad')[0],'retry')

    def test_expiration_redirect_and_success(self):
        for status in [404,410]: self.assertEqual(push_worker.outcome(status,1,5),('failed','subscription_expired',1,True))
        for status in [301,302,307,400,401,403]: self.assertEqual(push_worker.outcome(status,1,5)[0],'failed')
        self.assertEqual(push_worker.outcome(201,1,5)[0],'sent')

    def test_disabled_or_invalid_configuration(self):
        with patch.dict(os.environ,{'WEB_PUSH_ENABLED':'false'}): self.assertIsNone(web_push.configuration())
        with patch.dict(os.environ,{'WEB_PUSH_ENABLED':'true','VAPID_PRIVATE_KEY':'invalid'}): self.assertIsNone(web_push.configuration())

    @unittest.skipUnless(importlib.util.find_spec('cryptography') and importlib.util.find_spec('pywebpush'), 'cryptography unavailable: dependency install blocked by network')
    def test_real_vapid_key_generation_roundtrip(self):
        from backend.generate_vapid import generate
        public,private=generate()
        with patch.dict(os.environ,{'WEB_PUSH_ENABLED':'true','VAPID_PUBLIC_KEY':public,'VAPID_PRIVATE_KEY':private,'VAPID_SUBJECT':'mailto:ops@example.com'}):
            self.assertEqual(web_push.configuration()['public'],public)
        web_push.verify_point(public)


class DispatchTest(unittest.IsolatedAsyncioTestCase):
    async def run_dispatch(self,provider_result=(201,None),eligible=True,provider_error=None):
        calls=[]
        def upstream(req):
            name=req.url.path.rsplit('/',1)[-1]; data=json.loads(req.content); calls.append((name,data))
            self.assertEqual(req.headers['apikey'],'sb_secret_fixture')
            if name=='push_claim': return httpx.Response(200,json=[{'id':SID,'lease_token':UID,'attempts':1}])
            if name=='push_prepare': return httpx.Response(200,json=({'endpoint':BODY['endpoint'],'keys':BODY['keys'],
                'kind':'stok','notification_id':UID,'device':SID} if eligible else None))
            return httpx.Response(200,json=True)
        async with httpx.AsyncClient(base_url='https://db.invalid',transport=httpx.MockTransport(upstream)) as client:
            request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(client=client)))
            with patch.dict(os.environ,{'SUPABASE_SERVICE_ROLE_KEY':'sb_secret_fixture','PUSH_BATCH_SIZE':'1'}), \
                 patch('backend.push_worker.configuration',return_value={'private':'fixture','subject':'mailto:ops@example.com'}), \
                 patch('backend.push_worker.send',return_value=provider_result,side_effect=provider_error) as send:
                result=await push_worker.dispatch(request)
                return result,calls,send.call_count

    async def test_dispatch_prepares_and_finishes_with_lease(self):
        result,calls,count=await self.run_dispatch()
        self.assertEqual([name for name,_ in calls],['push_claim','push_prepare','push_finish'])
        self.assertEqual(calls[-1][1]['p_token'],UID)
        self.assertEqual(calls[-1][1]['p_status'],'sent')
        self.assertEqual(result['processed'],1)

    async def test_resolved_banned_or_role_changed_job_is_not_sent(self):
        result,calls,count=await self.run_dispatch(eligible=False)
        self.assertEqual(count,0)
        self.assertEqual(result['processed'],0)

    async def test_provider_expiration_deactivates_subscription(self):
        _,calls,_=await self.run_dispatch((410,None))
        self.assertTrue(calls[-1][1]['p_expired'])

    async def test_provider_timeout_retries(self):
        _,calls,_=await self.run_dispatch(provider_error=TimeoutError())
        self.assertEqual(calls[-1][1]['p_status'],'retry')

    async def test_provider_throttle_respects_retry_after(self):
        _,calls,_=await self.run_dispatch((429,'300'))
        self.assertEqual(calls[-1][1]['p_delay'],300)

    async def test_bad_subscription_error_is_sanitized(self):
        _,calls,_=await self.run_dispatch(provider_error=ValueError('secret endpoint'))
        self.assertNotIn('secret',json.dumps(calls[-1]))
        self.assertEqual(calls[-1][1]['p_status'],'failed')

class ProviderBoundaryTest(unittest.TestCase):
    def test_payload_is_generic_and_redirects_are_disabled(self):
        observed={}
        class Session:
            def __enter__(self): return self
            def __exit__(self,*args): pass
            def request(self,method,url,**kwargs):
                observed.update(kwargs)
                return SimpleNamespace(status_code=201,headers={})
        class ProviderError(Exception): pass
        def provider(**kwargs):
            observed['payload']=json.loads(kwargs['data'])
            observed['trust_env']=kwargs['requests_session'].trust_env
            return kwargs['requests_session'].request('POST',kwargs['subscription_info']['endpoint'],allow_redirects=True)
        modules={'requests':SimpleNamespace(Session=Session,RequestException=OSError),
                 'pywebpush':SimpleNamespace(webpush=provider,WebPushException=ProviderError)}
        subscription={'endpoint':BODY['endpoint'],'keys':BODY['keys'],'device':SID,'kind':'stok','notification_id':UID,
                      'title':'PRIVATE supplier','body':'SECRET revenue'}
        with patch.dict('sys.modules',modules),patch('backend.push_worker.endpoint_url'):
            self.assertEqual(push_worker.send(subscription,{'private':'private','subject':'mailto:ops@example.com'}),(201,None))
        self.assertFalse(observed['allow_redirects']);self.assertFalse(observed['trust_env'])
        self.assertNotIn('SECRET',json.dumps(observed['payload']));self.assertNotIn('PRIVATE',json.dumps(observed['payload']))
        self.assertEqual(observed['payload']['device'],SID)
        self.assertEqual(observed['payload']['url'],'/notifikasi')
