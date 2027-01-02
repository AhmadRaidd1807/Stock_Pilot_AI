"""Phase9 mocked API boundaries; SQL concurrency requires disposable PostgreSQL."""
import unittest
from unittest.mock import patch
from backend import test_automation as fixtures
from backend.receiving import parse_po_reference
from fastapi import HTTPException
from backend.operations import Product,Batch
from uuid import UUID
UID='00000000-0000-4000-a000-000000000002'
class Phase9Test(unittest.TestCase):
 setUp=fixtures.AutomationTest.setUp
 def upstream(self,request):
  result=fixtures.AutomationTest.upstream(self,request)
  if request.url.path.endswith('/pos_receipts') and result.status_code==200:
   import httpx
   return httpx.Response(200,json=[])
  return result
 llm=fixtures.AutomationTest.llm
 def test_auto_identifier_inputs(self):
  self.assertIsNone(Product(name='Sample',category='Makanan').sku)
  self.assertIsNone(Batch(product_id=UID,expiry_date='2099-01-01').batch_code)
 def test_category_write_roles(self):
  self.role='staf'
  self.assertEqual(self.client.post('/api/v1/categories',json={'name':'Food'}).status_code,403)
  self.assertEqual(self.client.patch('/api/v1/categories/'+UID,json={'name':'Food','is_active':False}).status_code,403)
  self.assertEqual(self.calls,[])
 def test_category_no_actor_spoof(self):
  self.assertEqual(self.client.post('/api/v1/categories',json={'name':'Food','created_by':UID}).status_code,422)
 def test_receiving_reference(self):
  self.assertEqual(parse_po_reference('STOCKPILOT:PO:v1:'+UID),UUID(UID))
  for code in ['STOCKPILOT:PRODUCT:v1:'+UID,UID,'STOCKPILOT:PO:v1:bad']:
   with self.assertRaises(HTTPException):parse_po_reference(code)
 def test_receiving_staff_and_bad_quantity(self):
  body={'po_id':UID,'item_id':UID,'request_id':UID,'qty':1,'expiry_date':'2099-01-01'}
  self.role='staf';self.assertEqual(self.client.post('/api/v1/receiving/batches',json=body).status_code,403)
  self.role='admin';self.assertEqual(self.client.post('/api/v1/receiving/batches',json=body|{'qty':0}).status_code,422)
 def test_receiving_uses_atomic_rpc_and_retains_idempotency_key(self):
  body={'po_id':UID,'item_id':UID,'request_id':UID,'qty':1,'expiry_date':'2099-01-01','sell_price':'120.50'}
  self.assertEqual(self.client.post('/api/v1/receiving/batches',json=body).status_code,201)
  import json
  args=json.loads(self.calls[-1].content);self.assertEqual(args['p_request'],UID);self.assertEqual(args['p_price'],'120.50')
  self.assertTrue(self.calls[-1].url.path.endswith('rpc/receive_po_batch'))

 def test_pos_rejects_client_price_discount_and_actor(self):
  body={'request_id':UID,'items':[{'product_id':UID,'qty':1}],'expected_total':'12.50','payment_method':'cash','amount_received':'20.00'}
  for invalid in [body|{'actor_id':UID},body|{'discount':'1'},body|{'items':[{'product_id':UID,'qty':1,'unit_price':0}]},body|{'amount_received':'1'}]:
   self.assertEqual(self.client.post('/api/v1/pos/checkout',json=invalid).status_code,422)
 def test_pos_uses_server_pricing_rpc(self):
  body={'request_id':UID,'items':[{'product_id':UID,'qty':1}],'expected_total':'12.50','payment_method':'cash','amount_received':'20.00'}
  self.assertEqual(self.client.post('/api/v1/pos/checkout',json=body).status_code,201)
  import json
  args=json.loads(self.calls[-1].content);self.assertEqual(args['p_id'],UID);self.assertNotIn('unit_price',args['p_items'][0]);self.assertEqual(args['p_expected'],'12.50')
 def test_staff_receipt_history_is_scoped(self):
  self.role='staf';self.assertEqual(self.client.get('/api/v1/pos/receipts').status_code,200)
  self.assertEqual(self.calls[-1].url.params['actor_id'],'eq.'+UID)
 def test_staff_cannot_map_barcode(self):
  self.role='staf';self.assertEqual(self.client.post('/api/v1/categories/product/'+UID+'/barcode',json={'code':'000123'}).status_code,403)

 def test_manual_stock_in_manager_only(self):
  body={'request_id':UID,'product_id':UID,'qty':2,'expiry_date':'2099-01-01','reason':'Stok awal','sell_price':'100.00'}
  self.role='staf';self.assertEqual(self.client.post('/api/v1/receiving/manual',json=body).status_code,403)
  self.role='admin';self.assertEqual(self.client.post('/api/v1/receiving/manual',json=body).status_code,201)
  self.assertTrue(self.calls[-1].url.path.endswith('rpc/manual_stock_in'))
 def test_non_sale_stock_out_requires_reason(self):
  body={'request_id':UID,'product_id':UID,'qty':2}
  self.assertEqual(self.client.post('/api/v1/receiving/stock-out',json=body).status_code,422)
  self.role='staf';self.assertEqual(self.client.post('/api/v1/receiving/stock-out',json=body|{'reason':'Barang rusak'}).status_code,201)
  import json
  self.assertEqual(json.loads(self.calls[-1].content)['p_kind'],'out')
 def test_report_financial_boundary(self):
  self.role='staf';self.assertEqual(self.client.get('/api/v1/pos/report?start=2027-01-01&end=2027-01-02').status_code,403)
  self.role='owner';self.assertEqual(self.client.get('/api/v1/pos/report?start=2027-01-03&end=2027-01-02').status_code,422)
 def test_disabled_or_stale_order_receiving_lookup(self):
  from backend.receiving import lookup
  from types import SimpleNamespace
  import asyncio
  from backend.security import Profile
  from unittest.mock import AsyncMock
  caller=Profile(id=UID,role='admin',full_name='QA',created_at='')
  for status,fulfillment in [('draft','pending_order'),('rejected','pending_order'),('approved','received'),('approved','cancelled')]:
   with patch('backend.receiving.detail',new=AsyncMock(return_value={'status':status,'fulfillment':fulfillment})):
    with self.assertRaises(HTTPException):asyncio.run(lookup('STOCKPILOT:PO:v1:'+UID,SimpleNamespace(),caller,{}))
 def test_pos_duplicate_product_and_fractional_quantity(self):
  body={'request_id':UID,'items':[{'product_id':UID,'qty':1}],'expected_total':'1','payment_method':'qris'}
  self.assertEqual(self.client.post('/api/v1/pos/checkout',json=body|{'items':body['items']*2}).status_code,422)
  self.assertEqual(self.client.post('/api/v1/pos/checkout',json=body|{'items':[{'product_id':UID,'qty':1.5}]}).status_code,422)
 def test_price_overflow_nonfinite_and_unauthorized_methods(self):
  base={'request_id':UID,'items':[{'product_id':UID,'qty':1}],'expected_total':'1','payment_method':'qris'}
  for key,value in [('expected_total','NaN'),('expected_total','9999999999999.00'),('payment_method','auto-qris-paid')]:
   self.assertEqual(self.client.post('/api/v1/pos/checkout',json=base|{key:value}).status_code,422)

 def test_only_owner_cancels_remaining_receiving(self):
  for role,expected in [('staf',403),('admin',403),('owner',200)]:
   self.role=role;self.assertEqual(self.client.post('/api/v1/purchase-orders/'+UID+'/cancel-receiving',json={'reason':'Supplier cancelled'}).status_code,expected)
 def test_price_snapshot_receipt_status_is_server_scoped(self):
  from backend.pos import with_status
  from types import SimpleNamespace
  from unittest.mock import AsyncMock
  import asyncio
  with patch('backend.pos.rest',new=AsyncMock(return_value={UID:'partially_voided'})) as db:
   rows=asyncio.run(with_status([{'id':UID,'total':'12.50'}],SimpleNamespace(),{}))
   self.assertEqual(rows[0]['status'],'partially_voided');self.assertEqual(rows[0]['total'],'12.50')
   self.assertEqual(db.call_args.kwargs['json'],{'p_ids':[UID]})
