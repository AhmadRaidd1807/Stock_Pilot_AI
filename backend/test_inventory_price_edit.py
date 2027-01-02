"""Price edit HTTP contracts under existing gate/JWT; never calls live Supabase."""
import json
import unittest
from backend import test_backend_gate as fixture
class InventoryPriceEditTest(unittest.TestCase):
 setUp=fixture.ProfileAndPricesTest.setUp
 upstream=fixture.ProfileAndPricesTest.upstream
 call=fixture.ProfileAndPricesTest.call
 def test_price_write_only_targets_single_canonical_price_table_with_actor_context(self):
  for role in ('owner','admin'):
   self.role=role;self.calls.clear()
   response=self.call('PUT','/product-prices/'+fixture.OTHER,json={'sell_price':'12500.50'})
   self.assertEqual(response.status_code,200)
   writes=[request for request in self.calls if request.method in ('POST','PATCH','DELETE')]
   self.assertEqual(len(writes),1);request=writes[0]
   self.assertEqual(request.url.path,'/rest/v1/product_prices')
   self.assertEqual(json.loads(request.content),{'product_id':fixture.OTHER,'sell_price':'12500.50'})
   self.assertEqual(request.url.params['on_conflict'],'product_id')
   self.assertEqual(request.headers['Authorization'],'Bearer user-token')
   self.assertEqual(request.headers['x-stockpilot-backend'],'fixture-gate')
 def test_staff_price_write_is_denied_before_any_business_write(self):
  self.role='staf'
  self.assertEqual(self.call('PUT','/product-prices/'+fixture.OTHER,json={'sell_price':'1.00'}).status_code,403)
  self.assertFalse(any(request.method in ('POST','PATCH','DELETE') for request in self.calls))
 def test_invalid_price_payload_never_mutates_products_stock_or_history(self):
  for value in ('NaN','Infinity','-1','0.001','1000000000000'):
   self.calls.clear()
   self.assertEqual(self.call('PUT','/product-prices/'+fixture.OTHER,json={'sell_price':value}).status_code,422)
   self.assertFalse(any(request.method in ('POST','PATCH','DELETE') for request in self.calls))
 def test_zero_price_is_explicit_not_missing(self):
  self.assertEqual(self.call('PUT','/product-prices/'+fixture.OTHER,json={'sell_price':'0.00'}).status_code,200)
  self.assertEqual(json.loads(self.calls[-1].content)['sell_price'],'0.00')
