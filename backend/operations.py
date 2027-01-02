"""Operational API. All PostgREST calls retain the caller's JWT and RLS."""
import os
import logging
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from postgrest import AsyncPostgrestClient, APIError
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import field_validator, BaseModel, ConfigDict, Field, StringConstraints, ValidationError, model_validator

if __package__:
    from .analytics_engine import stock_status as classify_stock, expiry_status
    from .security import Caller, Headers, plain_text
    from .financial import FinancialJoinError, join_financial_rows, product_ids
else:  # service Vercel dengan root "backend"
    from analytics_engine import stock_status as classify_stock, expiry_status
    from security import Caller, Headers, plain_text
    from financial import FinancialJoinError, join_financial_rows, product_ids

router = APIRouter(prefix="/api/v1")
Text = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=240)]
Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
Day = timezone(timedelta(hours=7))
Offset = Annotated[int, Query(ge=0)]
Limit = Annotated[int, Query(ge=1, le=100)]


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


    @field_validator("*")
    @classmethod
    def check_text(cls, value):
        return plain_text(value)


class Product(Input):
    sku: Text
    name: Text
    unit: Text = "pcs"
    category: Text | None = None
    supplier_id: UUID | None = None
    buy_price: Money = Decimal(0)
    min_stock: int = Field(0, ge=0, le=2147483647, strict=True)
    qr_code: Text | None = None


class Supplier(Input):
    name: Text
    contact: Text | None = None
    lead_time_days: int = Field(3, ge=0, strict=True)
    moq: int = Field(1, ge=1, strict=True)


class Batch(Input):
    product_id: UUID
    batch_code: Text
    expiry_date: date


class Transaction(Input):
    request_id: UUID
    product_id: UUID
    batch_id: UUID | None = None
    qty: int = Field(ge=-2147483647, le=2147483647, strict=True)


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
    qty: int = Field(gt=0, le=2147483647, strict=True)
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
        raise HTTPException(403, "Akses database ditolak pada " + path +
                            ". Jalankan supabase/migrations/008_grants.sql di Supabase SQL Editor untuk memperbaiki GRANT peran authenticated." + suffix)
    if response.status_code == 401:
        raise HTTPException(401, "Supabase menolak autentikasi permintaan." + suffix)
    if code == "57014" or response.status_code == 504:
        raise HTTPException(504, "Waktu tunggu database habis." + suffix)
    if code in ("PGRST000","PGRST001","PGRST002","PGRST003") or response.status_code == 503:
        raise HTTPException(503, "Layanan database atau pool koneksi Supabase belum tersedia." + suffix)
    if code == "55P03":
        raise HTTPException(409, "Coverage sedang sibuk; transaksi dibatalkan. Periksa kembali sebelum mencoba lagi.")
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



PRODUCT_FIELDS = "id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status"
PRODUCT_BASE_FIELDS = "id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at"
SALES_FIELDS = "id,product_id,batch_id,qty,sold_on,created_by,created_at"


def product_write_response(row):
    result = {key: value for key, value in row.items() if key in PRODUCT_BASE_FIELDS.split(",")}
    stock, minimum = result.get("stock"), result.get("min_stock")
    if isinstance(stock, int) and not isinstance(stock, bool) and isinstance(minimum, int) and not isinstance(minimum, bool):
        result["stock_status"] = classify_stock(stock, minimum)
    else:
        result.update(saved=True, message="Produk tersimpan, tetapi status stok tidak tersedia. Periksa daftar sebelum mencoba lagi.")
    return result


async def attach_financials(request, headers, rows, kind):
    """Join the selected page by ID; any missing/ambiguous RPC data fails closed."""
    if not rows:
        return rows
    try:
        ids = product_ids(rows)
    except FinancialJoinError as error:
        raise HTTPException(502, str(error)) from None
    rpc = "manager_product_financials" if kind == "products" else "manager_sales_financials"
    financials = await rest(request, headers, "POST", "rpc/" + rpc,
                            json={"p_ids": ids, "p_limit": len(ids), "p_offset": 0})
    try:
        return join_financial_rows(rows, financials, kind)
    except FinancialJoinError as error:
        raise HTTPException(502, str(error)) from None


def caller_table(request, headers, table):
    # Use the PostgREST client from supabase-py with request-scoped JWT headers.
    http = request.app.state.client
    return AsyncPostgrestClient(str(http.base_url.join("/rest/v1")), headers=headers,
                                http_client=http, retry_enabled=False).table(table)


async def write_master(query):
    try:
        return (await query.execute()).data
    except APIError as exc:
        status = {"23505": 409, "23503": 422, "23514": 422, "42501": 403}.get(exc.code, 502)
        raise HTTPException(status, "Perubahan data master ditolak.") from None


def master_routes(name, table, schema, search_columns, sortable):
    def projection(role):
        if name == "products":
            return "id,sku,name,stock,stock_status" if role == "staf" else PRODUCT_FIELDS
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
        if caller.role == "staf":
            if product_id:
                params["id"] = f"eq.{product_id}"
            params["staff_id"] = f"eq.{caller.id}"
            rows = await rest(request, headers, "GET", "assigned_products", params=params)
            return [{k: v for k, v in row.items() if k in projection(caller.role).split(",")} for row in rows]
        rows = await rest(request, headers, "GET", table, params=params)
        if name == "products":
            for row in rows:
                row.pop("buy_price", None)
            if caller.role in ("owner", "admin"):
                rows = await attach_financials(request, headers, rows, "products")
        if name == "batches":
            today = datetime.now(Day).date()
            threshold = expiry_warning_days()
            for row in rows:
                remaining = (date.fromisoformat(row["expiry_date"]) - today).days
                row["status"] = {"expired":"Kedaluwarsa","expiring":"Mendekati kedaluwarsa","safe":"Aman"}[expiry_status(remaining,threshold)]
        return rows

    @router.get("/" + name + "/{item_id}", name="detail_" + name)
    async def detail(item_id: UUID, request: Request, caller: Caller, headers: Headers):
        if caller.role == "staf":
            rows = await rest(request, headers, "GET", "assigned_products", params={
                "staff_id": f"eq.{caller.id}", "id": f"eq.{item_id}", "select": projection(caller.role)})
            if not rows:
                raise HTTPException(403, "Produk tidak ditugaskan.")
            return {k: v for k, v in rows[0].items() if k in projection(caller.role).split(",")}
        rows = await rest(request, headers, "GET", table, params={"id": f"eq.{item_id}", "select": projection(caller.role)})
        if not rows:
            raise HTTPException(404, "Data tidak ditemukan.")
        if name == "products":
            rows[0].pop("buy_price", None)
            if caller.role in ("owner", "admin"):
                rows = await attach_financials(request, headers, rows, "products")
        return rows[0]

    @router.post("/" + name, status_code=201, name="create_" + name)
    async def create(body: schema, request: Request, caller: Caller, headers: Headers):
        manager(caller)
        query = caller_table(request, headers, "products" if name == "products" else table).insert(
            body.model_dump(mode="json"))
        rows = await write_master(query.select(PRODUCT_BASE_FIELDS) if name == "products" else query)
        if name == "products":
            if not rows:
                # A successful upstream response can be committed without a returned row.
                # Do not invite a duplicate create by treating missing representation as failure.
                return {"saved": True, "id": None,
                        "message": "Produk tersimpan, tetapi detail tidak tersedia. Periksa daftar sebelum mencoba lagi."}
            result = product_write_response(rows[0])
            if not result.get("id"):
                result.update(saved=True, message="Produk tersimpan, tetapi ID tidak tersedia. Periksa daftar sebelum mencoba lagi.")
            return result
        return rows[0]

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
        query = caller_table(request, headers, "products" if name == "products" else table).update(
            merged.model_dump(mode="json", include=set(body))).eq("id", str(item_id))
        rows = await write_master(query.select(PRODUCT_BASE_FIELDS) if name == "products" else query)
        if not rows:
            raise HTTPException(404, "Data tidak ditemukan.")
        if name == "products":
            return product_write_response(rows[0])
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


@router.get("/product-identifiers/lookup")
async def lookup_identifier(request: Request, caller: Caller, headers: Headers,
                            code: Annotated[str, Query(min_length=1, max_length=240)]):
    code = code.strip()
    if not code or any(ord(c) < 32 or ord(c) == 127 for c in code):
        raise HTTPException(422, "Kode tidak valid.")
    # Identifiers are matched literally, never interpreted as URLs or query syntax.
    matches = {}
    for column in ("sku", "qr_code"):
        if caller.role == "staf":
            # Filter the assignment first. Unassigned codes return the same 404 as unknown codes.
            links = await rest(request, headers, "GET", "stock_assignments", params={
                "select": "products!inner(id,sku,name,stock)", "staff_id": f"eq.{caller.id}",
                "products." + column: "eq." + code, "limit": 2})
            rows = [link["products"] for link in links if isinstance(link.get("products"), dict)]
            fields = ("id", "sku", "name", "stock")
        else:
            rows = await rest(request, headers, "GET", "inventory_products_operational",
                              params={"select": PRODUCT_FIELDS, column: "eq." + code, "limit": 2})
            fields = PRODUCT_FIELDS.split(",")
        for row in rows:
            clean = {key: row[key] for key in fields if key in row}
            try:
                identity = str(UUID(str(clean["id"])))
            except (KeyError, ValueError, TypeError, AttributeError):
                raise HTTPException(502, "Identitas produk tidak valid.") from None
            clean["id"] = identity
            matches[identity] = clean
    if len(matches) > 1:
        raise HTTPException(409, "Kode cocok dengan beberapa produk. Periksa identifier.")
    if not matches:
        raise HTTPException(404, "Produk dengan kode ini tidak ditemukan.")
    return next(iter(matches.values()))


@router.get("/smart-inventory/fefo")
async def fefo_candidate(request: Request, caller: Caller, headers: Headers, product_id: UUID):
    today = datetime.now(Day).date()
    rows = await rest(request, headers, "GET", "product_batches", params={
        "select": "id,product_id,batch_code,expiry_date,qty",
        "product_id": f"eq.{product_id}", "qty": "gt.0",
        "expiry_date": f"gte.{today.isoformat()}", "order": "expiry_date.asc,id.asc", "limit": 1,
    })
    if not rows:
        return {"batch": None}
    row = rows[0]
    try:
        if len(rows) != 1 or UUID(str(row["product_id"])) != product_id or date.fromisoformat(row["expiry_date"]) < today:
            raise ValueError()
        UUID(str(row["id"]))
        if not isinstance(row["qty"], int) or isinstance(row["qty"], bool) or row["qty"] <= 0 or not isinstance(row["batch_code"], str):
            raise ValueError()
    except (KeyError, ValueError, TypeError, AttributeError):
        raise HTTPException(502, "Respons batch tidak valid.") from None
    return {"batch": {key: row[key] for key in ("id","product_id","batch_code","expiry_date","qty")}}


master_routes("products", "inventory_products_operational", Product, ("name", "sku"), ("name", "sku", "stock", "created_at"))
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


class CartLine(Input):
    id: UUID
    product_id: UUID
    batch_id: UUID | None = None
    qty: int = Field(gt=0, le=100000, strict=True)
    unit_price: Money


class Cart(Input):
    receipt_id: UUID
    sold_on: date
    items: list[CartLine] = Field(min_length=1, max_length=30)

    @model_validator(mode="after")
    def unique_lines(self):
        if len({line.id for line in self.items}) != len(self.items):
            raise ValueError("Baris keranjang duplikat")
        return self


class Void(Input):
    reason: Text = Field(max_length=200)


@router.post("/sales/cart", status_code=201)
async def sell_cart(body: Cart, request: Request, caller: Caller, headers: Headers):
    await rest(request, headers, "POST", "rpc/sale_cart", json={
        "p_receipt": str(body.receipt_id), "p_date": body.sold_on.isoformat(),
        "p_items": [line.model_dump(mode="json") for line in body.items]})
    return {"receipt_id": str(body.receipt_id)}


@router.post("/sales/{item_id}/void")
async def void_sale(item_id: UUID, body: Void, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    await rest(request, headers, "POST", "rpc/void_sale", json={"p_sale": str(item_id), "p_reason": body.reason})
    return {"ok": True}


@router.get("/sales/{item_id}/receipt")
async def sale_receipt(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    """All remaining lines of the receipt that contains this sale. Prices are manager-only."""
    manager(caller)
    link = await rest(request, headers, "GET", "sale_receipt_lines",
                      params={"sale_id": f"eq.{item_id}", "select": "receipt_id"})
    ids, receipt = [str(item_id)], str(item_id)
    if link:
        receipt = str(UUID(str(link[0]["receipt_id"])))
        lines = await rest(request, headers, "GET", "sale_receipt_lines",
                           params={"receipt_id": f"eq.{receipt}", "select": "sale_id", "limit": 30})
        ids = [str(UUID(str(row["sale_id"]))) for row in lines]
    rows = await rest(request, headers, "GET", "sales", params={
        "id": "in.(" + ",".join(ids) + ")", "select": SALES_FIELDS + ",products(name,sku)", "order": "id.asc"})
    if not rows:
        raise HTTPException(404, "Penjualan tidak ditemukan.")
    for row in rows:
        row.pop("unit_price", None)
    return {"receipt_id": receipt, "lines": await attach_financials(request, headers, rows, "sales")}


def history_routes(name, table, column):
    @router.get("/" + name, name="history_" + table)
    async def history(request: Request, caller: Caller, headers: Headers, product_id: UUID | None = None,
                      type: Literal["in", "out", "adjustment"] | None = None, start: date | None = None,
                      end: date | None = None, q: str = "", limit: Limit = 25, offset: Offset = 0):
        fields = (SALES_FIELDS + ",products!inner(sku,name),product_batches(batch_code)"
                  if table == "sales" else "*,products!inner(sku,name),product_batches(batch_code)")
        params = {"select": fields, "order": column + ".desc,id.desc", "limit": limit, "offset": offset}
        if product_id:
            params["product_id"] = f"eq.{product_id}"
        if q:
            params["products.or"] = f"(sku.ilike.{pattern(q)},name.ilike.{pattern(q)})"
        if type and table == "stock_movements":
            params["type"] = "eq." + type
        add_dates(params, column, start, end, column == "created_at")
        rows = await rest(request, headers, "GET", table, params=params)
        if table == "sales":
            for row in rows:
                row.pop("unit_price", None)
            if caller.role in ("owner", "admin"):
                rows = await attach_financials(request, headers, rows, "sales")
        return rows


history_routes("stock-movements", "stock_movements", "created_at")
history_routes("sales", "sales", "sold_on")


@router.get("/sales/{item_id}")
async def sale_detail(item_id: UUID, request: Request, caller: Caller, headers: Headers):
    fields = SALES_FIELDS + ",products(name,sku),product_batches(batch_code)"
    rows = await rest(request, headers, "GET", "sales", params={"id": f"eq.{item_id}", "select": fields})
    if not rows:
        raise HTTPException(404, "Penjualan tidak ditemukan.")
    for row in rows:
        row.pop("unit_price", None)
    if caller.role in ("owner", "admin"):
        rows = await attach_financials(request, headers, rows, "sales")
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


class DashboardAttention(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sku: str
    name: str
    stock: int
    min_stock: int


class DashboardActivity(BaseModel):
    model_config = ConfigDict(extra="ignore")
    type: str
    qty: int
    name: str
    created_at: str


class DashboardTrend(BaseModel):
    model_config = ConfigDict(extra="ignore")
    day: str
    masuk: int
    keluar: int
    terjual: int


class DashboardSummary(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sku: int
    low: int
    empty: int
    value: str | None
    expiry_days: int
    expiring: int
    expired: int
    units: int
    revenue: str | None
    attention: list[DashboardAttention]
    activities: list[DashboardActivity]
    trend: list[DashboardTrend]


@router.get("/dashboard/summary")
async def summary(request: Request, caller: Caller, headers: Headers, days: Annotated[int, Query(ge=1, le=90)] = 7):
    horizon = expiry_warning_days()
    result = await rest(request, headers, "POST", "rpc/inventory_summary", json={"p_days": days, "p_warning": horizon})
    if not isinstance(result, dict):
        raise HTTPException(502, "Respons ringkasan dashboard tidak valid.")
    # Treat every unrecognised field as untrusted, including nested fields.
    if caller.role == "staf":
        result = {**result, "value": None, "revenue": None}
    try:
        return DashboardSummary.model_validate(result).model_dump()
    except ValidationError:
        raise HTTPException(502, "Respons ringkasan dashboard tidak valid.") from None