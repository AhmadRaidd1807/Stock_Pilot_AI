"""Specific selling-price endpoints; caller JWT and existing table RLS remain authoritative."""
from decimal import Decimal
from uuid import UUID
from typing import Annotated
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field
if __package__:
    from .security import Caller, Headers
else:
    from security import Caller, Headers
router = APIRouter(prefix='/api/v1')

class Price(BaseModel):
    model_config = ConfigDict(extra='forbid')
    sell_price: Decimal = Field(ge=0, max_digits=14, decimal_places=2)

async def prices_db(request, headers, method, **kwargs):
    response = await request.app.state.client.request(method,'/rest/v1/product_prices',headers=headers,**kwargs)
    if response.is_error:
        if response.status_code in (401,403): raise HTTPException(403,'Akses harga jual ditolak.')
        raise HTTPException(502,'Harga jual belum dapat diproses. Periksa layanan dan migration 015.')
    return response.json() if response.content else None

@router.get('/product-prices')
async def prices(request: Request, caller: Caller, headers: Headers,
                 ids: Annotated[str, Query(min_length=1,max_length=3700)]):
    try:
        identifiers = list(dict.fromkeys(str(UUID(value)) for value in ids.split(',')))
        if len(identifiers)>100: raise ValueError()
    except ValueError:
        raise HTTPException(422,'Daftar produk harus berisi maksimal 100 UUID.') from None
    return await prices_db(request,headers,'GET',params={'select':'product_id,sell_price','product_id':'in.('+','.join(identifiers)+')','limit':100})

@router.put('/product-prices/{product_id}')
async def set_price(product_id: UUID, body: Price, request: Request, caller: Caller, headers: Headers):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Harga jual hanya dapat diubah Owner atau Admin.')
    await prices_db(request,{**headers,'Prefer':'resolution=merge-duplicates,return=minimal'},'POST',
                    params={'on_conflict':'product_id'},json={'product_id':str(product_id),'sell_price':str(body.sell_price)})
    return {'saved':True}
