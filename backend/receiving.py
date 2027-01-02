"""Typed QR receiving; QR identifies a PO and never grants authorization."""
from datetime import date
from uuid import UUID
from fastapi import APIRouter,HTTPException,Request
from pydantic import Field
if __package__:
 from .procurement import detail
 from .operations import Input,Money,manager,rest,expiry_warning_days
 from .security import Caller,Headers
else:
 from procurement import detail
 from operations import Input,Money,manager,rest,expiry_warning_days
 from security import Caller,Headers
router=APIRouter(prefix='/api/v1/receiving')
def parse_po_reference(reference):
 prefix='STOCKPILOT:PO:v1:'
 if not reference.startswith(prefix): raise HTTPException(422,'Gunakan QR Purchase Order versi 1, bukan QR produk atau batch.')
 try: return UUID(reference[len(prefix):])
 except ValueError: raise HTTPException(422,'Reference PO tidak valid.') from None
@router.get('/lookup')
async def lookup(reference:str,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 po=await detail(parse_po_reference(reference),request,caller,headers)
 if po.get('receiving_cancelled_at'):raise HTTPException(409,'Sisa penerimaan PO sudah dibatalkan oleh Owner.')
 if po['status']!='approved' or po['fulfillment'] not in ('pending_order','ordered','partially_received'): raise HTTPException(409,'PO belum disetujui atau sudah selesai diterima.')
 return po
class ReceiveBatch(Input):
 po_id:UUID
 item_id:UUID
 request_id:UUID
 qty:int=Field(gt=0,le=100000,strict=True)
 expiry_date:date
 note:str=Field(default='',max_length=500)
 sell_price:Money|None=None
@router.post('/batches',status_code=201)
async def receive(body:ReceiveBatch,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 return {'id':await rest(request,headers,'POST','rpc/receive_po_batch',json={
 'p_po':str(body.po_id),'p_item':str(body.item_id),'p_request':str(body.request_id),'p_qty':body.qty,
 'p_expiry':body.expiry_date.isoformat(),'p_note':body.note,'p_price':str(body.sell_price) if body.sell_price is not None else None})}

class ManualStockIn(Input):
 request_id:UUID
 product_id:UUID
 qty:int=Field(gt=0,le=100000,strict=True)
 expiry_date:date
 reason:str=Field(min_length=1,max_length=240)
 sell_price:Money|None=None
@router.post('/manual',status_code=201)
async def manual(body:ManualStockIn,request:Request,caller:Caller,headers:Headers):
 manager(caller)
 return {'id':await rest(request,headers,'POST','rpc/manual_stock_in',json={
 'p_id':str(body.request_id),'p_product':str(body.product_id),'p_qty':body.qty,'p_expiry':body.expiry_date.isoformat(),
 'p_reason':body.reason,'p_price':str(body.sell_price) if body.sell_price is not None else None})}

class StockOut(Input):
 request_id:UUID
 product_id:UUID
 batch_id:UUID|None=None
 qty:int=Field(gt=0,le=100000,strict=True)
 reason:str=Field(min_length=1,max_length=240)
@router.post('/stock-out',status_code=201)
async def stock_out(body:StockOut,request:Request,caller:Caller,headers:Headers):
 return {'id':await rest(request,headers,'POST','rpc/inventory_transaction',json={'p_id':str(body.request_id),'p_kind':'out',
 'p_product':str(body.product_id),'p_qty':body.qty,'p_batch':str(body.batch_id) if body.batch_id else None,'p_reason':body.reason})}

@router.get('/product/{product_id}/summary')
async def product_summary(product_id:UUID,request:Request,caller:Caller,headers:Headers):
 return await rest(request,headers,'POST','rpc/phase9_product_inventory',json={'p_product':str(product_id),'p_days':expiry_warning_days()})
