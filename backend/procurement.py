"""Purchase-order reads and transactional RPCs under the verified user's JWT."""
from datetime import date, datetime, time
from decimal import Decimal
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Request
from pydantic import Field

if __package__:
    from .operations import Day, Input, Limit, Money, Offset, manager, pattern, rest
    from .security import Caller, Headers
else:
    from operations import Day, Input, Limit, Money, Offset, manager, pattern, rest
    from security import Caller, Headers

router = APIRouter(prefix="/api/v1/purchase-orders")
fields = ("id,code,status,supplier_id,reason,notes,revision,created_by_ai,created_at,decided_at,"
          "receiving_cancelled_at,receiving_cancelled_by,receiving_cancelled_reason,ordered_at,fulfillment,needs_review,review_note,decision_note,suppliers(name),"
          "purchase_order_items:po_lines")


class Line(Input):
    product_id: UUID
    qty: int = Field(gt=0, le=100000, strict=True)
    unit_cost: Money


class Draft(Input):
    supplier_id: UUID
    reason: str = Field(min_length=1, max_length=500)
    notes: str = Field(default="", max_length=500)
    items: list[Line] = Field(min_length=1, max_length=100)


class Edit(Draft):
    revision: int = Field(ge=0)


class Receipt(Input):
    item_id: UUID
    request_id: UUID
    qty: int = Field(gt=0, le=100000, strict=True)
    batch_id: UUID | None = None
    note: str = Field(default="", max_length=500)


def totals(order):
    histories = {}
    for receipt in order.pop("po_history", []):
        histories.setdefault(receipt["item_id"], []).append(receipt)
    total = Decimal(0)
    for item in order["purchase_order_items"]:
        subtotal = Decimal(item["cost_text"]) * item["qty"]
        total += subtotal
        item["subtotal"] = str(subtotal)
        item["po_receipts"] = histories.get(item["id"], [])
        item["remaining"] = item["qty"] - item["received"]
    return {**order, "total": str(total)}


@router.get("")
async def listing(request: Request, caller: Caller, headers: Headers, limit: Limit = 100, offset: Offset = 0,
                  q: str = "", supplier_id: UUID | None = None, start: date | None = None, end: date | None = None,
                  status: Literal["draft", "approved", "rejected"] | None = None):
    manager(caller)
    params = {"select": fields, "order": "created_at.desc,id", "limit": limit, "offset": offset}
    if status:
        params["status"] = "eq." + status
    if supplier_id:
        params["supplier_id"] = f"eq.{supplier_id}"
    if q.strip():
        params["or"] = "(code.ilike." + pattern(q.strip()) + ",reason.ilike." + pattern(q.strip()) + ")"
    if start and end and end < start:
        raise HTTPException(422, "Rentang tanggal terbalik.")
    dates = []
    if start:
        dates.append("created_at.gte." + datetime.combine(start, time.min, Day).isoformat())
    if end:
        dates.append("created_at.lte." + datetime.combine(end, time.max, Day).isoformat())
    if dates:
        params["and"] = "(" + ",".join(dates) + ")"
    return [totals(row) for row in await rest(request, headers, "GET", "purchase_orders", params=params)]


@router.get("/{po_id}")
async def detail(po_id: UUID, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    rows = await rest(request, headers, "GET", "purchase_orders", params={"select": fields + ",po_history", "id": f"eq.{po_id}"})
    if not rows:
        raise HTTPException(404, "PO tidak ditemukan.")
    return totals(rows[0])


async def save(request, caller, headers, body, po_id=None):
    manager(caller)
    if len({line.product_id for line in body.items}) != len(body.items):
        raise HTTPException(422, "Produk yang sama hanya boleh dipilih sekali.")
    result = await rest(request, headers, "POST", "rpc/save_manual_po", json={
        "p_po": str(po_id) if po_id else None, "p_revision": getattr(body, "revision", None),
        "p_supplier": str(body.supplier_id), "p_reason": body.reason, "p_notes": body.notes,
        "p_items": [line.model_dump(mode="json") for line in body.items]})
    return {"id": result}


@router.post("", status_code=201)
async def create(body: Draft, request: Request, caller: Caller, headers: Headers):
    return await save(request, caller, headers, body)


@router.patch("/{po_id}")
async def edit(po_id: UUID, body: Edit, request: Request, caller: Caller, headers: Headers):
    return await save(request, caller, headers, body, po_id)


@router.post("/{po_id}/order")
async def order(po_id: UUID, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    return {"id": await rest(request, headers, "POST", "rpc/mark_po_ordered", json={"p_po": str(po_id)})}


@router.post("/{po_id}/receipts")
async def receive(po_id: UUID, body: Receipt, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    return {"id": await rest(request, headers, "POST", "rpc/receive_po_item", json={
        "p_po": str(po_id), "p_item": str(body.item_id), "p_request": str(body.request_id),
        "p_qty": body.qty, "p_batch": str(body.batch_id) if body.batch_id else None, "p_note": body.note})}

class CancelReceiving(Input):
 reason:str=Field(min_length=1,max_length=500)
@router.post('/{po_id}/cancel-receiving')
async def cancel_receiving(po_id:UUID,body:CancelReceiving,request:Request,caller:Caller,headers:Headers):
 if caller.role!='owner':raise HTTPException(403,'Hanya Owner dapat membatalkan sisa penerimaan.')
 return {'id':await rest(request,headers,'POST','rpc/cancel_po_receiving',json={'p_po':str(po_id),'p_reason':body.reason})}
