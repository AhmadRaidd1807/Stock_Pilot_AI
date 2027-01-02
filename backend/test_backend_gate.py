"""Mock integration: gate headers, user JWT, price RBAC and profile validation. No shared DB writes."""
import os
import json
import asyncio
import unittest
from unittest.mock import patch
import httpx
from fastapi import HTTPException
from fastapi.testclient import TestClient
from backend.database_client import gate_hook
from backend.main import app
UID='00000000-0000-4000-a000-000000000001'
OTHER='00000000-0000-4000-a000-000000000002'

class GateTest(unittest.IsolatedAsyncioTestCase):
    async def test_origin_path_and_user_context(self):
        seen=[]
        async def upstream(req):
            seen.append(req);return httpx.Response(200,json={})
        with patch.dict(os.environ,{'SUPABASE_BACKEND_GATE_SECRET':'fixture-gate'}):
            async with httpx.AsyncClient(base_url='https://db.invalid',transport=httpx.MockTransport(upstream),event_hooks={'request':[gate_hook('https://db.invalid')]}) as client:
                await client.get('/rest/v1/profiles',headers={'Authorization':'Bearer USER-JWT','apikey':'anon'})
                self.assertEqual(seen[-1].headers['x-stockpilot-backend'],'fixture-gate')
                self.assertEqual(seen[-1].headers['Authorization'],'Bearer USER-JWT')
                await client.get('/auth/v1/user',headers={'x-stockpilot-backend':'untrusted'})
                self.assertNotIn('x-stockpilot-backend',seen[-1].headers)
                for url in ['https://evil.invalid/rest/v1/profiles','http://db.invalid/rest/v1/profiles','https://db.invalid:444/rest/v1/profiles']:
                    with self.assertRaises(HTTPException): await client.get(url)
                self.assertEqual(len(seen),2)
    async def test_missing_invalid_secret_fails_before_network(self):
        for secret in ['', 'bad\nvalue','bad value']:
            with patch.dict(os.environ,{'SUPABASE_BACKEND_GATE_SECRET':secret}):
                with self.assertRaises(HTTPException) as err:
                    await gate_hook('https://db.invalid')(httpx.Request('GET','https://db.invalid/rest/v1/profiles'))
                self.assertEqual(err.exception.status_code,503)
                self.assertNotIn(secret or 'not-a-secret',str(err.exception.detail))
    async def test_existing_internal_service_role_does_not_require_user_gate_secret(self):
        with patch.dict(os.environ,{'SUPABASE_BACKEND_GATE_SECRET':'','SUPABASE_SERVICE_ROLE_KEY':'sb_secret_fixture'}):
            request=httpx.Request('POST','https://db.invalid/rest/v1/rpc/push_claim',headers={'apikey':'sb_secret_fixture'})
            await gate_hook('https://db.invalid')(request)
            self.assertNotIn('x-stockpilot-backend',request.headers)

    async def test_redirect_not_followed(self):
        calls=[]
        def upstream(req):
            calls.append(req);return httpx.Response(302,headers={'location':'https://evil.invalid/'})
        with patch.dict(os.environ,{'SUPABASE_BACKEND_GATE_SECRET':'fixture'}):
            async with httpx.AsyncClient(base_url='https://db.invalid',transport=httpx.MockTransport(upstream),follow_redirects=False,event_hooks={'request':[gate_hook('https://db.invalid')]}) as client:
                self.assertEqual((await client.get('/rest/v1/profiles')).status_code,302)
        self.assertEqual(len(calls),1)

class ProfileAndPricesTest(unittest.TestCase):
    def setUp(self):
        self.role='owner';self.banned=False;self.disabled=False;self.identity_status=200;self.wrong=False;self.calls=[]
        self.env=patch.dict(os.environ,{'SUPABASE_ANON_KEY':'anon','SUPABASE_BACKEND_GATE_SECRET':'fixture-gate'})
        self.env.start();self.addCleanup(self.env.stop)
        app.dependency_overrides.clear()
        self.db=httpx.AsyncClient(base_url='https://db.invalid',transport=httpx.MockTransport(self.upstream),event_hooks={'request':[gate_hook('https://db.invalid')]})
        app.state.client=self.db
        self.client=TestClient(app);self.addCleanup(self.client.close);self.addCleanup(lambda:asyncio.run(self.db.aclose()))
    def upstream(self,req):
        self.calls.append(req)
        if req.url.path=='/auth/v1/user':
            self.assertNotIn('x-stockpilot-backend',req.headers)
            return httpx.Response(self.identity_status,json={'id':UID,'is_disabled':self.disabled,'banned_until':'2099-01-01T00:00:00Z' if self.banned else None})
        self.assertEqual(req.headers['x-stockpilot-backend'],'fixture-gate')
        self.assertEqual(req.headers['Authorization'],'Bearer user-token')
        if req.url.path.endswith('/profiles'):
            self.assertEqual(req.url.params['id'],'eq.'+UID)
            return httpx.Response(200,json=[{'id':OTHER if self.wrong else UID,'full_name':'QA','role':self.role,'created_at':''}])
        if req.url.path.endswith('/product_prices'):
            return httpx.Response(200,json=[{'product_id':OTHER,'sell_price':10}])
        return httpx.Response(404,json={})
    def call(self,method,path,**kwargs):
        return self.client.request(method,'/api/v1'+path,headers={'Authorization':'Bearer user-token','x-stockpilot-backend':'client-forgery'},**kwargs)
    def test_profiles_all_roles_and_no_secret_output(self):
        for role in ['owner','admin','staf']:
            self.role=role;r=self.call('GET','/me')
            self.assertEqual(r.status_code,200);self.assertEqual(r.json()['id'],UID)
            self.assertNotIn('fixture-gate',r.text)
    def test_invalid_expired_missing_token(self):
        for status in [401,403]:
            self.identity_status=status;self.assertEqual(self.call('GET','/me').status_code,401)
        self.assertEqual(self.client.get('/api/v1/me').status_code,401)
    def test_banned_disabled_and_cross_identity(self):
        self.banned=True;self.assertEqual(self.call('GET','/me').status_code,403)
        self.banned=False;self.disabled=True;self.assertEqual(self.call('GET','/me').status_code,403)
        self.disabled=False;self.wrong=True;self.assertEqual(self.call('GET','/me').status_code,403)
    def test_missing_gate_blocks_profile_after_authentication(self):
        with patch.dict(os.environ, {'SUPABASE_BACKEND_GATE_SECRET': ''}):
            response=self.call('GET','/me')
        self.assertEqual(response.status_code,503)
        self.assertIn('SUPABASE_BACKEND_GATE_SECRET',response.json()['detail'])
        self.assertEqual(len(self.calls),1)

    def test_prices_read_and_manager_write(self):
        for role in ['owner','admin','staf']:
            self.role=role
            self.assertEqual(self.call('GET','/product-prices?ids='+OTHER).status_code,200)
            self.assertEqual(self.call('PUT','/product-prices/'+OTHER,json={'sell_price':'12.50'}).status_code,403 if role=='staf' else 200)
    def test_prices_invalid_inputs_and_spoofed_identity(self):
        self.assertEqual(self.call('GET','/product-prices?ids=bad').status_code,422)
        for body in [{'sell_price':-1},{'sell_price':1,'user_id':UID},{'sell_price':'1.123'}]:
            self.assertEqual(self.call('PUT','/product-prices/'+OTHER,json=body).status_code,422)
