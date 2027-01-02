"""API for assigned counts. The database commits decisions and movements together."""
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import AfterValidator, Field, StringConstraints

if __package__:
    from .operations import Input, Money
    from .security import Caller, plain_text
else:
    from operations import Input, Money
    from security import Caller, plain_text

router = APIRouter(prefix="/api/v1")
Quantity = Annotated[int, Field(strict=True, ge=0, le=2147483647)]
Reason = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500), AfterValidator(plain_text)]


class Assignment(Input):
    product_id: UUID
    staff_id: UUID


class Count(Input):
    product_id: UUID
    expected_stock: Quantity
    physical_stock: Quantity
    reason: Reason


class Review(Input):
    decision: Literal["approved", "rejected"]
    batch_id: UUID | None = None


class Price(Input):
    sell_price: Money


def actor(caller, prefix):
    return {prefix + "_by": str(caller.id), prefix + "_role": caller.role,
            prefix + "_at": datetime.now(timezone.utc).isoformat()}


@router.post("/stock-assignments", status_code=201)
async def assign_product(body: Assignment, request: Request, caller: Caller):
    data = {**body.model_dump(mode="json"), **actor(caller, "assigned")}
    return (await request.app.state.db.table("stock_assignments").insert(data).execute()).data[0]


@router.get("/stock-assignments")
async def assignments(request: Request, caller: Caller, offset: int = Query(0, ge=0)):
    return (await request.app.state.db.table("stock_assignments").select("*")
            .order("assigned_at", desc=True).range(offset, offset + 99).execute()).data


@router.delete("/stock-assignments/{assignment_id}")
async def unassign(assignment_id: UUID, request: Request, caller: Caller):
    rows = (await request.app.state.db.table("stock_assignments").delete()
            .eq("id", str(assignment_id)).execute()).data
    if not rows:
        raise HTTPException(404, "Penugasan tidak ditemukan.")
    return {"id": assignment_id}


@router.post("/stock-counts", status_code=201)
async def submit_count(body: Count, request: Request, caller: Caller):
    db = request.app.state.db
    if caller.role == "staf":
        rows = (await db.table("stock_assignments").select("id").eq("staff_id", str(caller.id))
                .eq("product_id", str(body.product_id)).execute()).data
        if not rows:
            raise HTTPException(403, "Produk tidak ditugaskan.")
    data = {**body.model_dump(mode="json"), **actor(caller, "submitted")}
    return (await db.table("stock_counts").insert(data).execute()).data[0]


@router.get("/stock-counts")
async def count_history(request: Request, caller: Caller, offset: int = Query(0, ge=0),
                        status: Literal["pending", "approved", "rejected"] | None = None):
    query = request.app.state.db.table("stock_counts").select("*")
    if status:
        query = query.eq("status", status)
    return (await query.order("submitted_at", desc=True).order("id").range(offset, offset + 99).execute()).data


@router.post("/stock-counts/{count_id}/decision")
async def review_count(count_id: UUID, body: Review, request: Request, caller: Caller):
    data = {**actor(caller, "reviewed"), "status": body.decision,
            "batch_id": str(body.batch_id) if body.batch_id else None}
    rows = (await request.app.state.db.table("stock_counts").update(data)
            .eq("id", str(count_id)).eq("status", "pending").execute()).data
    if not rows:
        raise HTTPException(409, "Hasil tidak ditemukan atau sudah diproses.")
    return rows[0]


@router.get("/prices")
async def prices(request: Request, caller: Caller, ids: str = Query(min_length=36, max_length=3699)):
    try:
        keys = [str(UUID(item)) for item in ids.split(",")]
    except ValueError:
        raise HTTPException(422, "ID produk tidak valid.") from None
    return (await request.app.state.db.table("product_prices").select("product_id,sell_price")
            .in_("product_id", keys).execute()).data


@router.post("/prices/{product_id}")
async def save_price(product_id: UUID, body: Price, request: Request, caller: Caller):
    return (await request.app.state.db.table("product_prices").upsert({
        "product_id": str(product_id), "sell_price": str(body.sell_price)
    }).execute()).data[0]
