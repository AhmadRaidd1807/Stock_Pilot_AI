"""Mocked HTTP/RLS-context contracts. No writes to the shared database."""
import json
import unittest
from uuid import UUID
import httpx
from backend import test_product_write as fixtures

ID=fixtures.ID
CATEGORY='00000000-0000-4000-8000-000000000002'
SUPPLIER='00000000-0000-4000-8000-000000000003'
class ProductCreationFixTest(unittest.TestCase):
 setUp=fixtures.ProductWriteTest.setUp
 def upstream(self,request):
  if request.url.path.endswith('/product_categories'):
   self.calls.append(request)
   if getattr(self,'missing_category',False):return httpx.Response(200,json=[])
   return httpx.Response(200,json=[{'id':CATEGORY,'name':'Minuman','code':'CAT-0001','is_active':not getattr(self,'inactive',False)}])
  if request.url.path.endswith('/inventory_suppliers'):
   self.calls.append(request)
   if request.url.params.get('id'):return httpx.Response(200,json=[{'id':SUPPLIER,'name':'Supplier A'}])
  response=fixtures.ProductWriteTest.upstream(self,request)
  if request.url.path.endswith('/inventory_products_operational') and request.method=='GET' and getattr(self,'has_category',False):
   return httpx.Response(200,json=[{**fixtures.PRODUCT,'category_id':CATEGORY,'category':'Minuman'}])
  if request.url.path.endswith('/inventory_products_operational') and request.method=='GET' and getattr(self,'has_supplier',False):
   return httpx.Response(200,json=[{**fixtures.PRODUCT,'supplier_id':SUPPLIER}])
  return response
 def test_create_without_sku_and_override_manual_input_uses_database_generator(self):
  for extra in ({},{'sku':'MANUAL'},{'sku':None}):
   self.calls.clear()
   result=self.client.post('/api/v1/products',json={'name':'Produk','category_id':CATEGORY,**extra})
   self.assertEqual(result.status_code,201)
   payload=json.loads(self.calls[-1].content)
   self.assertIsNone(payload['sku']);self.assertNotIn('stock',payload)
   self.assertNotIn('category_id',payload);self.assertEqual(payload['category'],'Minuman')
 def test_category_id_is_authoritative_and_persists_through_023_trigger_contract(self):
  result=self.client.post('/api/v1/products',json={'name':'Produk','category_id':CATEGORY,'category':'Forged name'})
  self.assertEqual(result.status_code,201)
  self.assertEqual(json.loads(self.calls[-1].content)['category'],'Minuman')
  self.assertEqual(self.calls[0].url.params['id'],'eq.'+CATEGORY)
 def test_invalid_or_inactive_category_never_writes(self):
  for flag in ('missing_category','inactive'):
   setattr(self,flag,True);self.calls.clear()
   result=self.client.post('/api/v1/products',json={'name':'Produk','category_id':CATEGORY})
   self.assertEqual(result.status_code,422)
   self.assertFalse(any(x.method=='POST' for x in self.calls))
   setattr(self,flag,False)
  self.assertEqual(self.client.post('/api/v1/products',json={'name':'Produk','category_id':'bad'}).status_code,422)
 def test_existing_inactive_category_can_be_retained(self):
  self.inactive=True;self.has_category=True
  self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'category_id':CATEGORY,'name':'Edited'}).status_code,200)
  self.assertEqual(json.loads(self.calls[-1].content),{'name':'Edited','category':'Minuman'})
 def test_new_inactive_category_cannot_be_assigned_to_old_product(self):
  self.inactive=True
  self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'category_id':CATEGORY}).status_code,422)
  self.assertFalse(any(x.method=='PATCH' for x in self.calls))
 def test_permanent_identifiers_cannot_be_changed(self):
  for body in ({'sku':'CHANGED'},{'qr_code':'CHANGED'},{'sku':None}):
   self.calls.clear()
   self.assertEqual(self.client.patch('/api/v1/products/'+ID,json=body).status_code,422)
   self.assertFalse(any(x.method=='PATCH' for x in self.calls))
 def test_edit_unchanged_identifiers_are_not_forwarded(self):
  result=self.client.patch('/api/v1/products/'+ID,json={'sku':'SKU-1','qr_code':None,'name':'Edited'})
  self.assertEqual(result.status_code,200)
  self.assertEqual(json.loads(self.calls[-1].content),{'name':'Edited'})
  self.assertEqual(result.json()['sku'],'SKU-1');self.assertIsNone(result.json()['qr_code'])
 def test_category_name_and_code_case_insensitive_search_and_active_flag(self):
  for query in ('minu','cat-0001','CAT-0001','x"),code.eq.bad'):
   self.assertEqual(self.client.get('/api/v1/categories',params={'q':query,'active':'true'}).status_code,200)
   params=self.calls[-1].url.params
   self.assertIn('name.ilike.',params['or']);self.assertIn('code.ilike.',params['or'])
   self.assertEqual(params['is_active'],'eq.true')
 def test_supplier_search_edit_clear_and_read_labels(self):
  self.assertEqual(self.client.get('/api/v1/suppliers?q=Supplier').status_code,200)
  self.assertIn('name.ilike.',self.calls[-1].url.params['or'])
  for identity in (SUPPLIER,None):
   self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'supplier_id':identity}).status_code,200)
   self.assertEqual(json.loads(self.calls[-1].content),{'supplier_id':identity})
  self.has_supplier=True;self.role='staf'
  result=self.client.get('/api/v1/products/'+ID)
  self.assertEqual(result.json()['supplier_name'],'Supplier A');self.assertNotIn('buy_price',result.json())
 def test_legacy_nullable_category_supplier_and_roles(self):
  for role in ('owner','admin'):
   self.role=role
   self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'name':'Legacy'}).status_code,200)
  self.role='staf';self.calls.clear()
  self.assertEqual(self.client.post('/api/v1/products',json={'name':'No','category_id':CATEGORY}).status_code,403)
  self.assertEqual(self.client.patch('/api/v1/products/'+ID,json={'supplier_id':SUPPLIER}).status_code,403)
  self.assertEqual(self.calls,[])
 def test_existing_category_detail_can_resolve_inactive_selection(self):
  self.inactive=True
  response=self.client.get('/api/v1/categories/'+CATEGORY)
  self.assertEqual(response.status_code,200);self.assertFalse(response.json()['is_active'])
  self.assertNotIn('is_active',self.calls[-1].url.params)
