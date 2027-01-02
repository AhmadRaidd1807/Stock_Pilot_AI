"""Stock-in/API selector contracts: mocked transports, no shared DB operations."""
import json
import unittest
import httpx
from backend import test_product_write as fixture
ID=fixture.ID
class StockInIntegrationTest(unittest.TestCase):
 setUp=fixture.ProductWriteTest.setUp
 def upstream(self,request):
  if request.url.path.endswith('/inventory_batches'):
   self.calls.append(request);return httpx.Response(200,json=[{'id':ID,'product_id':ID,'batch_code':'BCH-1','expiry_date':'2099-01-01','qty':2}])
  if request.url.path.endswith('/rpc/manual_stock_in'):
   self.calls.append(request);return httpx.Response(200,json=ID)
  return fixture.ProductWriteTest.upstream(self,request)
 def body(self,**patch):return {'request_id':ID,'product_id':ID,'qty':2,'expiry_date':'2099-01-01','reason':'Stok awal',**patch}
 def test_manager_receiving_reuses_rpc_and_database_generated_batch(self):
  for role in ('owner','admin'):
   self.role=role;self.calls.clear()
   response=self.client.post('/api/v1/receiving/manual',json=self.body())
   self.assertEqual(response.status_code,201);self.assertEqual(response.json()['id'],ID)
   self.assertEqual(len(self.calls),1);call=self.calls[0];payload=json.loads(call.content)
   self.assertEqual(call.url.path,'/rest/v1/rpc/manual_stock_in');self.assertEqual(payload['p_id'],ID)
   self.assertEqual(payload['p_product'],ID);self.assertEqual(payload['p_qty'],2);self.assertIsNone(payload['p_price'])
   self.assertNotIn('batch_code',payload);self.assertNotIn('stock',payload)
   self.assertEqual(call.headers['Authorization'],'Bearer fixture')
 def test_staff_denied_before_stock_in_rpc(self):
  self.role='staf'
  self.assertEqual(self.client.post('/api/v1/receiving/manual',json=self.body()).status_code,403);self.assertEqual(self.calls,[])
 def test_invalid_stock_in_fields_and_identity_spoof_never_write(self):
  for patch in ({'qty':0},{'qty':1.5},{'qty':True},{'qty':100001},{'expiry_date':'2099-02-30'},{'reason':''},{'batch_code':'MANUAL'},{'actor_id':ID},{'sell_price':'NaN'}):
   self.calls.clear();self.assertEqual(self.client.post('/api/v1/receiving/manual',json=self.body(**patch)).status_code,422);self.assertEqual(self.calls,[])
 def test_retry_forwards_same_key_and_payload_not_new_batch_requests(self):
  for _ in range(2):self.assertEqual(self.client.post('/api/v1/receiving/manual',json=self.body()).status_code,201)
  self.assertEqual(self.calls[0].content,self.calls[1].content);self.assertTrue(all(call.url.path.endswith('rpc/manual_stock_in') for call in self.calls))
 def test_optional_price_is_exact_decimal_and_can_be_explicit_zero(self):
  for price in ('8000.50','0.00',None):
   self.assertEqual(self.client.post('/api/v1/receiving/manual',json=self.body(sell_price=price)).status_code,201)
   self.assertEqual(json.loads(self.calls[-1].content)['p_price'],price)
 def test_product_selector_filters_real_category_id_and_searches_name_sku_qr(self):
  response=self.client.get('/api/v1/products',params={'q':'SKU-000001','category_id':ID,'supplier_id':ID,'limit':25,'offset':25})
  self.assertEqual(response.status_code,200)
  call=next(call for call in self.calls if call.url.path.endswith('/inventory_products_operational'))
  self.assertEqual(call.url.params['category_id'],'eq.'+ID);self.assertEqual(call.url.params['supplier_id'],'eq.'+ID)
  for name in ('name','sku','qr_code'):self.assertIn(name+'.ilike.',call.url.params['or'])
  self.assertEqual(call.url.params['limit'],'25');self.assertEqual(call.url.params['offset'],'25')

 def test_sales_batch_selector_filters_positive_available_stock_and_expiry(self):
  result=self.client.get('/api/v1/batches',params={'product_id':ID,'available':'true','start':'2027-01-02'})
  self.assertEqual(result.status_code,200)
  self.assertEqual(self.calls[-1].url.params['qty'],'gt.0');self.assertEqual(self.calls[-1].url.params['product_id'],'eq.'+ID)
  self.assertIn('expiry_date.gte.2027-01-02',self.calls[-1].url.params['and'])
