"""Operational API. All PostgREST calls retain the caller's JWT and RLS."""
import os
import logging
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

if __package__:
    from .security import Caller, Headers
else:  # service Vercel dengan root "backend"
    from security import Caller, Headers

router = APIRouter(prefix="/api/v1")
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
Day = timezone(timedelta(hours=7))
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Product(Input):
    sku: Text
    name: Text
    unit: Text = "pcs"
    category: Text | None = None
    supplier_id: UUID | None = None
    buy_price: Money = Decimal(0)
    min_stock: int = Field(0, ge=0, le=2147483647)
    qr_code: Text | None = None


class Supplier(Input):
    name: Text
    contact: Text | None = None
    lead_time_days: int = Field(3, ge=0)
    moq: int = Field(1, ge=1)


class Batch(Input):
    product_id: UUID
    batch_code: Text
    expiry_date: date


class Transaction(Input):
    request_id: UUID
    product_id: UUID
    batch_id: UUID | None = None
    qty: int = Field(ge=-2147483647, le=2147483647)


class Movement(Transaction):
    type: Literal["in", "out", "adjustment"]
    reason: Text | None = None

    @model_validator(mode="after")
    def valid_direction(self):
        if self.qty == 0 or (self.type != "adjustment" and self.qty < 0):
            raise ValueError("Jumlah tidak sesuai arah transaksi")
        if self.type == "adjustment" and not self.reason:
            raise ValueError("Penyesuaian memerlukan alasan")
        return self


class Sale(Transaction):
    qty: int = Field(gt=0, le=2147483647)
    unit_price: Money
    sold_on: date


async def rest(request, headers, method, path, **options):
    response = await request.app.state.client.request(method, "/rest/v1/" + path, headers=headers, **options)
    if response.is_success:
        return response.json()
    try:
        error = response.json()
    except ValueError:
        error = None
    code = error.get("code") if isinstance(error, dict) else None
    code = code if isinstance(code, str) and re.fullmatch(r"(?:PGRST[0-9]{3}|[A-Z0-9]{5})", code) else None
    logging.getLogger(__name__).warning("PostgREST %s %s status=%d code=%s", method, path, response.status_code, code)
    suffix = f" [{code}]" if code else ""
    if code in ("PGRST202", "PGRST205", "42P01", "42883"):
        raise HTTPException(502, f"Objek database untuk {path} belum ditemukan. Periksa migration, signature dan schema cache." + suffix)
    if code in ("PGRST200", "PGRST201", "PGRST203", "PGRST204", "42703"):
        raise HTTPException(502, f"Kontrak kolom, relasi atau RPC untuk {path} tidak cocok dengan schema." + suffix)
    if code == "42501" or response.status_code == 403:
        raise HTTPException(403, "Akses database ditolak. Periksa role, grants dan RLS." + suffix)
    if response.status_code == 401:
        raise HTTPException(401, "Supabase menolak autentikasi permintaan." + suffix)
    if code == "57014" or response.status_code == 504:
        raise HTTPException(504, "Waktu tunggu database habis." + suffix)
    if code in ("PGRST000","PGRST001","PGRST002","PGRST003") or response.status_code == 503:
        raise HTTPException(503, "Layanan database atau pool koneksi Supabase belum tersedia." + suffix)
    if code == "PT409":
        raise HTTPException(409, "Kondisi PO telah berubah. Periksa status, sisa jumlah, dan riwayat penerimaan.")
    if code == "23505":
        raise HTTPException(409, "SKU, QR, atau identitas transaksi telah digunakan.")
    if code == "23503":
        raise HTTPException(422, "Referensi produk, supplier atau batch tidak valid.")
    if code == "23514":
        raise HTTPException(422, "Periksa saldo, jumlah, dan kecocokan batch dengan produk.")
    raise HTTPException(502, f"Supabase gagal memproses {path} (upstream HTTP {response.status_code})." + suffix)


def expiry_warning_days():
    try:
        days = int(os.getenv("EXPIRY_WARNING_DAYS", "30"))
        if 0 <= days <= 365:
            return days
    except ValueError:
        pass
    raise HTTPException(500, "Konfigurasi EXPIRY_WARNING_DAYS harus berupa angka 0 sampai 365.")


def manager(caller):
    if caller.role not in ("owner", "admin"):
        raise HTTPException(403, "Pengelolaan master dan adjustment memerlukan Owner atau Admin.")


def pattern(text):
    # Quote PostgREST filter values so search text cannot introduce OR clauses.
    escaped = text.replace("\\", "\\\\").replace('"', '\\"')
    return '"*' + escaped + '*"'


def master_routes(name, table, schema, search_columns, sortable):
    def projection(role):
        if name == "products" and role == "staf":
            return "id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status"
        return "*"

    @router.get("/" + name, name="list_" + name)
    async def listing(request: Request, caller: Caller, headers: Headers, offset: Offset = 0, limit: Limit = 25,
                      q: Annotated[str, Query(max_length=200)] = "", sort: str | None = None, descending: bool = False,
                      product_id: UUID | None = None, supplier_id: UUID | None = None, category: str | None = None,
                      stock_status: Literal["rendah", "habis", "aman"] | None = None,
                      start: date | None = None, end: date | None = None, max_lead_days: Annotated[int | None, Query(ge=0)] = None):
        sort = sort or sortable[0]
        if sort not in sortable:
            raise HTTPException(422, "Kolom sortir tidak valid.")
        params = {"select": projection(caller.role), "order": sort + (".desc" if descending else ".asc") + ",id",
                  "offset": offset, "limit": limit}
        if q.strip():
            params["or"] = "(" + ",".join(col + ".ilike." + pattern(q.strip()) for col in search_columns) + ")"
        if name == "products":
            for key, value in (("category", category), ("stock_status", stock_status), ("supplier_id", supplier_id)):
                if value is not None:
                    params[key] = f"eq.{value}"
        if name == "suppliers" and max_lead_days is not None:
            params["lead_time_days"] = f"lte.{max_lead_days}"
        if name == "batches":
            if product_id:
                params["product_id"] = f"eq.{product_id}"
            add_dates(params, "expiry_date", start, end)
        rows = await rest(request, headers, "GET", table, params=params)
        if name == "batches":
            today = datetime.now(Day).date()
            threshold = expiry_warning_days()
            for row in rows:
                remaining = (date.fromisoformat(row["expiry_date"]) - today).days
                row["status"] = ("Kedaluwarsa" if remaining < 0 else
                                 "Mendekati kedaluwarsa" if remaining <= threshold else "Aman")
        return rows

    @router.get("/" + name + "/{item_id}", name="detail_" + name)
    async def detail(item_id: UUID, request: Request, caller: Caller, headers: Headers):
        rows = await rest(request, headers, "GET", table, params={"id": f"eq.{item_id}", "select": projection(caller.role)})
        if not rows:
            raise HTTPException(404, "Data tidak ditemukan.")
        return rows[0]

    @router.post("/" + name, status_code=201, name="create_" + name)
    async def create(body: schema, request: Request, caller: Caller, headers: Headers):
        manager(caller)
        return (await rest(request, {**headers, "Prefer": "return=representation"}, "POST", table,
                           json=body.model_dump(mode="json")))[0]

    @router.patch("/" + name + "/{item_id}", name="update_" + name)
    async def update(item_id: UUID, body: dict, request: Request, caller: Caller, headers: Headers):
        manager(caller)
        if not body or set(body) - schema.model_fields.keys() or (name == "batches" and "product_id" in body):
            raise HTTPException(422, "Kolom perubahan tidak diizinkan.")
        old = await detail(item_id, request, caller, headers)
        try:
            merged = schema.model_validate({**{key: old[key] for key in schema.model_fields}, **body})
        except ValidationError:
            raise HTTPException(422, "Nilai perubahan tidak valid.") from None
        rows = await rest(request, {**headers, "Prefer": "return=representation"}, "PATCH", table,
                          params={"id": f"eq.{item_id}"}, json=merged.model_dump(mode="json", include=set(body)))
        if not rows:
            raise HTTPException(404, "Data tidak ditemukan.")
        return rows[0]


def add_dates(params, column, start, end, timestamps=False):
    if start and end and start > end:
        raise HTTPException(422, "Periode tidak valid.")
    bounds = []
    if start:
        bounds.append(f"{column}.gte.{start}" + ("T00:00:00+07:00" if timestamps else ""))
    if end:
        bounds.append(f"{column}.lt.{end + timedelta(days=1)}T00:00:00+07:00" if timestamps else f"{column}.lte.{end}")
    if bounds:
        params["and"] = "(" + ",".join(bounds) + ")"


master_routes("products", "inventory_products", Product, ("name", "sku"), ("name", "sku", "stock", "created_at"))
master_routes("suppliers", "inventory_suppliers", Supplier, ("name", "contact"), ("name", "lead_time_days", "moq"))
master_routes("batches", "inventory_batches", Batch, ("batch_code",), ("expiry_date", "batch_code", "qty"))


@router.post("/stock-movements")
async def move(body: Movement, request: Request, caller: Caller, headers: Headers):
    if body.type == "adjustment":
        manager(caller)
    return await rest(request, headers, "POST", "rpc/inventory_transaction", json={
        "p_id": str(body.request_id), "p_product": str(body.product_id), "p_batch": str(body.batch_id) if body.batch_id else None,
        "p_kind": body.type, "p_qty": body.qty, "p_reason": body.reason})


@router.post("/sales")
async def sell(body: Sale, request: Request, caller: Caller, headers: Headers):
    return await rest(request, headers, "POST", "rpc/inventory_transaction", json={
        "p_id": str(body.request_id), "p_product": str(body.product_id), "p_batch": str(body.batch_id) if body.batch_id else None,
        "p_kind": "sale", "p_qty": body.qty, "p_price": str(body.unit_price), "p_date": body.sold_on.isoformat()})


def history_routes(name, table, column):
    @router.get("/" + name, name="history_" + table)
    async def history(request: Request, caller: Caller, headers: Headers, product_id: UUID | None = None,
                      type: Literal["in", "out", "adjustment"] | None = None, start: date | None = None,
                      end: date | None = None, q: str = "", limit: Limit = 25, offset: Offset = 0):
        fields = "*,products!inner(sku,name),product_batches(batch_code)"
        params = {"select": fields, "order": column + ".desc,id.desc", "limit": limit, "offset": offset}
        if product_id:
            params["product_id"] = f"eq.{product_id}"
        if q:
            params["products.or"] = f"(sku.ilike.{pattern(q)},name.ilike.{pattern(q)})"
        if type and table == "stock_movements":
            params["type"] = "eq." + type
        add_dates(params, column, start, end, column == "created_at")
        return await rest(request, headers, "GET", table, params=params)


history_routes("stock-movements", "stock_movements", "created_at")
history_routes("sales", "sales", "sold_on")


@router.get("/sales/{item_id}")
async def sale_detail(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    rows = await rest(request, headers, "GET", "sales", params={"id": f"eq.{item_id}", "select": "*,products(name,sku),product_batches(batch_code)"})
    if not rows:
        raise HTTPException(404, "Penjualan tidak ditemukan.")
    return rows[0]


class Schedule(Input):
    name: Text
    task_type: Text
    frequency: Literal["harian", "mingguan", "bulanan"]
    run_time: Annotated[str, StringConstraints(pattern=r"^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$")]
    run_day: Text | None = None
    active: bool = True
    note: Text | None = None

    @model_validator(mode="after")
    def valid_schedule(self):
        if self.frequency == "harian":
            self.run_day = None
        elif not self.run_day:
            raise ValueError("Hari wajib diisi untuk jadwal mingguan/bulanan")
        return self


SCHEDULE_FIELDS = "id,name,task_type,frequency,run_time,run_day,active,last_run_at,note,created_by,created_at,updated_at"


@router.get("/schedules")
async def list_schedules(request: Request, caller: Caller, headers: Headers, offset: Offset = 0, limit: Limit = 25,
                         q: Annotated[str, Query(max_length=200)] = ""):
    manager(caller)
    params = {"select": SCHEDULE_FIELDS, "order": "created_at.desc,id.desc", "offset": offset, "limit": limit}
    if q.strip():
        params["or"] = "(" + ",".join(col + ".ilike." + pattern(q.strip()) for col in ("name", "task_type", "note")) + ")"
    return await rest(request, headers, "GET", "schedules", params=params)


@router.get("/schedules/{item_id}")
async def detail_schedule(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    rows = await rest(request, headers, "GET", "schedules", params={"id": f"eq.{item_id}", "select": SCHEDULE_FIELDS})
    if not rows:
        raise HTTPException(404, "Jadwal tidak ditemukan.")
    return rows[0]


@router.post("/schedules", status_code=201)
async def create_schedule(body: Schedule, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    payload = body.model_dump(mode="json")
    return (await rest(request, {**headers, "Prefer": "return=representation"}, "POST", "schedules", json=payload))[0]


@router.patch("/schedules/{item_id}")
async def update_schedule(item_id: UUID, body: dict, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    allowed = set(Schedule.model_fields.keys())
    if not body or set(body) - allowed:
        raise HTTPException(422, "Kolom perubahan tidak diizinkan.")
    old = await detail_schedule(item_id, request, caller, headers)
    try:
        merged = Schedule.model_validate({**{k: old[k] for k in Schedule.model_fields}, **body})
    except ValidationError:
        raise HTTPException(422, "Nilai perubahan tidak valid.") from None
    rows = await rest(request, {**headers, "Prefer": "return=representation"}, "PATCH", "schedules",
                      params={"id": f"eq.{item_id}"}, json=merged.model_dump(mode="json", include=set(body)))
    if not rows:
        raise HTTPException(404, "Jadwal tidak ditemukan.")
    return rows[0]


@router.delete("/schedules/{item_id}")
async def delete_schedule(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    rows = await rest(request, {**headers, "Prefer": "return=representation"}, "DELETE", "schedules",
                      params={"id": f"eq.{item_id}"})
    if not rows:
        raise HTTPException(404, "Jadwal tidak ditemukan.")
    return {"ok": True}


@router.post("/schedules/{item_id}/run")
async def mark_schedule_run(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    rows = await rest(request, {**headers, "Prefer": "return=representation"}, "PATCH", "schedules",
                      params={"id": f"eq.{item_id}"}, json={"last_run_at": datetime.now(timezone.utc).isoformat()})
    if not rows:
        raise HTTPException(404, "Jadwal tidak ditemukan.")
    return rows[0]


@router.get("/dashboard/summary")
async def summary(request: Request, caller: Caller, headers: Headers, days: Annotated[int, Query(ge=1, le=90)] = 7):
    horizon = expiry_warning_days()
    return await rest(request, headers, "POST", "rpc/inventory_summary", json={"p_days": days, "p_warning": horizon})
