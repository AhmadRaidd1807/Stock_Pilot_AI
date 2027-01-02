import os
"""POS specific endpoints: immutable receipt snapshots and server-authoritative checkout."""
from datetime import date,datetime
from uuid import UUID
from typing import Literal
from fastapi import APIRouter,Request,HTTPException
from pydantic import Field,model_validator
if __package__:
 from .operations import Input,Money,Offset,Limit,rest,Day,manager,pattern
 from .security import Caller,Headers
else:
 from operations import Input,Money,Offset,Limit,rest,Day,manager,pattern
 from security import Caller,Headers
router=APIRouter(prefix='/api/v1/pos')
FIELDS='id,code,actor_id,created_at,sold_on,store_name,payment_method,payment_reference,total,amount_received,change,items'
class Line(Input):
 product_id:UUID
 qty:int=Field(gt=0,le=100000,strict=True)
class Checkout(Input):
 request_id:UUID
 items:list[Line]=Field(min_length=1,max_length=30)
 expected_total:Money
 payment_method:Literal['cash','qris','transfer','debit','other']
 amount_received:Money|None=None
 payment_reference:str=Field(default='',max_length=200)
 @model_validator(mode='after')
 def valid(self):
  if len({line.product_id for line in self.items})!=len(self.items):raise ValueError('Produk duplikat')
  if self.payment_method=='cash' and (self.amount_received is None or self.amount_received<self.expected_total):raise ValueError('Pembayaran tunai kurang')
  return self
@router.post('/checkout',status_code=201)
async def checkout(body:Checkout,request:Request,caller:Caller,headers:Headers):
 result=await rest(request,headers,'POST','rpc/pos_checkout',json={'p_id':str(body.request_id),'p_items':[item.model_dump(mode='json') for item in body.items],
 'p_expected':str(body.expected_total),'p_method':body.payment_method,'p_paid':str(body.amount_received) if body.amount_received is not None else None,
 'p_reference':body.payment_reference,'p_date':datetime.now(Day).date().isoformat(),'p_store':os.getenv('STORE_NAME','StockPilot AI')})
 return {'id':result}
async def with_status(rows,request,headers):
 if not isinstance(rows,list):raise HTTPException(502,'Respons receipt tidak valid.')
 if not rows:return rows
 statuses=await rest(request,headers,'POST','rpc/pos_receipt_status',json={'p_ids':[str(row['id']) for row in rows]})
 if not isinstance(statuses,dict):raise HTTPException(502,'Status receipt tidak tersedia.')
 return [dict(row,status=statuses.get(str(row['id']),'unknown')) for row in rows]
@router.get('/receipts')
async def history(request:Request,caller:Caller,headers:Headers,offset:Offset=0,limit:Limit=25,q:str='',start:date|None=None,end:date|None=None,payment_method:Literal['cash','qris','transfer','debit','other']|None=None):
 params={'select':FIELDS,'order':'created_at.desc,id','offset':offset,'limit':limit}
 if len(q)>120:raise HTTPException(422,'Pencarian terlalu panjang.')
 if q:params['code']='ilike.'+pattern(q)
 if start and end and end<start:raise HTTPException(422,'Rentang tanggal terbalik.')
 dates=[]
 if start:dates.append('sold_on.gte.'+start.isoformat())
 if end:dates.append('sold_on.lte.'+end.isoformat())
 if dates:params['and']='('+','.join(dates)+')'
 if payment_method:params['payment_method']='eq.'+payment_method
 if caller.role=='staf':params['actor_id']='eq.'+str(caller.id)
 return await with_status(await rest(request,headers,'GET','pos_receipts',params=params),request,headers)
@router.get('/receipts/{receipt_id}')
async def receipt(receipt_id:UUID,request:Request,caller:Caller,headers:Headers):
 params={'select':FIELDS,'id':'eq.'+str(receipt_id)}
 if caller.role=='staf':params['actor_id']='eq.'+str(caller.id)
 rows=await rest(request,headers,'GET','pos_receipts',params=params)
 if not rows:raise HTTPException(404,'Struk tidak ditemukan.')
 return (await with_status(rows,request,headers))[0]

@router.get('/report')
async def report(start:date,end:date,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 if end<start or (end-start).days>89:raise HTTPException(422,'Gunakan rentang maksimum 90 hari.')
 return await rest(request,headers,'POST','rpc/phase9_operational_report',json={'p_start':start.isoformat(),'p_end':end.isoformat()})
