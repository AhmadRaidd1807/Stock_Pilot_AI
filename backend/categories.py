"""Phase 9 category endpoints, under the existing JWT/gate/RLS client."""
from uuid import UUID
from typing import Annotated
from fastapi import APIRouter, Request, HTTPException, Query
from pydantic import Field
if __package__:
 from .operations import Input,Text,Caller,Headers,Offset,Limit,manager,rest,pattern
else:
 from operations import Input,Text,Caller,Headers,Offset,Limit,manager,rest,pattern
router=APIRouter(prefix='/api/v1/categories')
class Category(Input):
 name: str=Field(min_length=1,max_length=120)
 description: str=Field(default='',max_length=1000)
class EditCategory(Category):
 is_active: bool=True
@router.get('')
async def listing(request:Request,caller:Caller,headers:Headers,offset:Offset=0,limit:Limit=25,q:Annotated[str,Query(max_length=200)]='',active:bool|None=None):
 params={'select':'id,code,name,description,is_active,created_at,updated_at,product_count:category_product_count','order':'name,id','limit':limit,'offset':offset}
 if q.strip(): params['or']='(name.ilike.'+pattern(q.strip())+',code.ilike.'+pattern(q.strip())+')'
 if active is not None: params['is_active']='eq.'+str(active).lower()
 return await rest(request,headers,'GET','product_categories',params=params)
@router.post('',status_code=201)
async def create(body:Category,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 return await rest(request,{**headers,'Prefer':'return=representation'},'POST','product_categories',json=body.model_dump())
@router.patch('/{category_id}')
async def edit(category_id:UUID,body:EditCategory,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 return await rest(request,{**headers,'Prefer':'return=representation'},'PATCH','product_categories',params={'id':'eq.'+str(category_id)},json=body.model_dump())

class Barcode(Input):
 code: str=Field(min_length=1,max_length=240)
 remove: bool=False
@router.post('/product/{product_id}/barcode')
async def barcode(product_id:UUID,body:Barcode,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 return {'code':await rest(request,headers,'POST','rpc/save_product_barcode',json={'p_product':str(product_id),'p_code':body.code,'p_remove':body.remove})}

@router.get('/product/{product_id}/barcodes')
async def barcodes(product_id:UUID,request:Request,caller:Caller,headers:Headers):
 return await rest(request,headers,'GET','product_identifiers',params={'select':'code,kinds','product_id':'eq.'+str(product_id),'limit':100})

@router.get('/{category_id}')
async def category_detail(category_id:UUID,request:Request,caller:Caller,headers:Headers):
 rows=await rest(request,headers,'GET','product_categories',params={'select':'id,code,name,is_active','id':'eq.'+str(category_id),'limit':1})
 if not rows:raise HTTPException(404,'Kategori tidak ditemukan.')
 return rows[0]
