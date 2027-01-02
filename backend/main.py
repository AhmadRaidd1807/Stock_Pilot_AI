import os
import re
from decimal import Decimal
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from datetime import datetime, timezone
from uuid import UUID

import httpx
from supabase import acreate_client, PostgrestAPIError
from pydantic import AfterValidator
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, StringConstraints

if __package__:  # lokal: dijalankan sebagai backend.main
    from .agent_api import router as agent_router
    from .procurement import router as procurement_router
    from .operations import router as operations_router
    from .analytics import router as analytics_router
    from .smart_inventory import router as smart_inventory_router
    from .automation import router as automation_router
    from .stock_counts import router as counts_router
    from .security import authorize, backend_gate, plain_text, Caller, Headers, Profile, PROFILE_FIELDS, checked
else:  # service Vercel dengan root "backend"
    from agent_api import router as agent_router
    from procurement import router as procurement_router
    from operations import router as operations_router
    from analytics import router as analytics_router
    from smart_inventory import router as smart_inventory_router
    from automation import router as automation_router
    from stock_counts import router as counts_router
    from security import authorize, backend_gate, plain_text, Caller, Headers, Profile, PROFILE_FIELDS, checked

# Isolated test processes may opt out; normal deployments keep the existing behavior.
if os.getenv("STOCKPILOT_DISABLE_DOTENV") != "1":
    load_dotenv(Path(__file__).with_name(".env.local"))


Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120), AfterValidator(plain_text)]
AccountRole = Literal["staff", "admin", "owner"]


class StaffAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: Name
    role: AccountRole = "staff"
    email: EmailStr
    password: SecretStr = Field(min_length=12, max_length=72)


@asynccontextmanager
async def lifespan(app: FastAPI):
    url = os.environ["SUPABASE_URL"].rstrip("/")
    local_api = re.fullmatch(r"http://(?:127\.0\.0\.1|localhost):[0-9]{1,5}", url)
    if not (url.startswith("https://") or local_api) or not os.getenv("SUPABASE_ANON_KEY"):
        raise RuntimeError("Periksa konfigurasi Supabase backend.")
    async with httpx.AsyncClient(base_url=url, timeout=12) as client, httpx.AsyncClient(timeout=45) as llm:
        key = os.getenv("SUPABASE_SERVICE_ROLE_KEY", "")
        app.state.db = await acreate_client(url, key) if key else None
        client.event_hooks["request"].append(backend_gate(app.state.db, key))
        app.state.client = client
        app.state.llm = llm
        try:
            yield
        finally:
            if app.state.db:
                await app.state.db.postgrest.aclose()


app = FastAPI(title="StockPilot AI", version="1.0", lifespan=lifespan, dependencies=[Depends(authorize)],
              docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(counts_router)


@app.exception_handler(PostgrestAPIError)
async def database_error(request, error):
    status = {"42501": 403, "23503": 409, "23505": 409, "23514": 409,
              "PT409": 409, "P0001": 409, "22003": 422}.get(error.code, 502)
    return JSONResponse({"detail": {403: "Akses ditolak.", 409: "Data berubah, duplikat, atau batch tidak sesuai.",
                                    422: "Nilai di luar batas."}.get(status, "Database tidak tersedia.")}, status_code=status)



app.include_router(operations_router)
app.include_router(procurement_router)
app.include_router(analytics_router)
app.include_router(smart_inventory_router)
app.include_router(automation_router)
frontend_origin = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173").strip().rstrip("/")
local_origins = [f"http://{host}:{port}" for host in ("localhost", "127.0.0.1") for port in (5173, 5174)]
allowed_origins = local_origins if frontend_origin in local_origins else [frontend_origin]
app.add_middleware(CORSMiddleware, allow_origins=allowed_origins,
                   allow_methods=["GET", "POST", "PATCH", "DELETE"], allow_headers=["Authorization", "Content-Type", "X-Image-Consent"])


@app.exception_handler(RequestValidationError)
async def invalid_input(request, error):
    return JSONResponse({"detail": "Periksa nama, email, password dan parameter permintaan."}, status_code=422)


@app.exception_handler(httpx.TimeoutException)
async def upstream_timeout(request, error):
    return JSONResponse({"detail": "Batas waktu koneksi ke layanan upstream terlampaui."}, status_code=504)


@app.exception_handler(httpx.RequestError)
async def unavailable(request, error):
    return JSONResponse({"detail": "Koneksi Supabase terputus. Periksa daftar akun sebelum mencoba lagi."}, status_code=503)


@app.get("/")
async def root():
    return {"application": "StockPilot AI Backend", "status": "running", "version": app.version,
            "documentation": app.docs_url, "health": "/api/v1/health"}


@app.get("/api/v1/health")
async def health():
    return {"status": "ok"}


@app.get("/api/v1/me")
async def me(caller: Caller) -> Profile:
    return caller


@app.get("/api/v1/users")
async def users(request: Request, caller: Caller, headers: Headers,
                offset: Annotated[int, Query(ge=0)] = 0,
                limit: Annotated[int, Query(ge=1, le=100)] = 50) -> list[Profile]:
    if caller.role not in ("admin", "owner"):
        raise HTTPException(403, "Daftar akun hanya untuk Admin dan Owner.")
    return checked(await request.app.state.client.get("/rest/v1/profiles", headers=headers, params={
        "select": PROFILE_FIELDS, "order": "created_at.desc,id.asc", "limit": limit, "offset": offset
    }))


@app.get("/api/v1/audit-logs")
async def audit_logs(request: Request, caller: Caller, headers: Headers,
                     offset: Annotated[int, Query(ge=0)] = 0,
                     limit: Annotated[int, Query(ge=1, le=100)] = 25,
                     action: Annotated[str | None, Query(max_length=120)] = None,
                     result: Annotated[str | None, Query(max_length=80)] = None):
    if caller.role not in ("owner", "admin"):
        raise HTTPException(403, "Audit Log hanya dapat dibaca Owner dan Admin.")
    params = {"select": "id,actor_id,actor_label,action,entity,description,result,created_at",
              "order": "created_at.desc,id.desc", "offset": offset, "limit": limit}
    for field, value in (("action", action), ("result", result)):
        if value:
            params[field] = f"eq.{value}"
    return checked(await request.app.state.client.get("/rest/v1/audit_logs", params=params, headers=headers))


def admin_headers(caller: Profile):
    if caller.role not in ("admin", "owner"):
        raise HTTPException(403, "Hanya Admin dan Owner dapat mengelola pembuatan akun staf.")
    key = os.getenv("SUPABASE_SERVICE_ROLE_KEY")
    if not key:
        raise HTTPException(503, "Provisioning akun belum dikonfigurasi.")
    headers = {"apikey": key}
    if not key.startswith("sb_secret_"):
        headers["Authorization"] = f"Bearer {key}"
    return headers


async def record_staff_creation(client, headers, actor_id, staff_id):
    try:
        response = await client.post("/rest/v1/rpc/record_staff_creation", headers=headers,
                                     json={"p_actor": str(actor_id), "p_staff": str(staff_id)})
        return response.is_success and response.json() is True
    except (httpx.RequestError, ValueError):
        return False


@app.post("/api/v1/users/{staff_id}/reconcile-audit")
async def reconcile_audit(staff_id: UUID, request: Request, caller: Caller):
    require(caller, "admin")
    headers = admin_headers(caller)
    if not await record_staff_creation(request.app.state.client, headers, caller.id, staff_id):
        raise HTTPException(409, "Audit belum terkonfirmasi. Periksa koneksi, migration, profil staf dan Admin pembuat.")
    return {"id": staff_id, "audit": "recorded"}


@app.post("/api/v1/users", status_code=201)
async def create_staff(request: Request, caller: Caller, body: StaffAccount):
    headers = admin_headers(caller)
    if body.role != "staff" and caller.role != "owner":
        raise HTTPException(403, "Admin hanya dapat membuat akun staff.")
    metadata = {"stockpilot_staff_creator": str(caller.id)}
    if caller.role == "owner":
        metadata["stockpilot_role"] = "staf" if body.role == "staff" else body.role
    response = await request.app.state.client.post("/auth/v1/admin/users", headers=headers, json={
        "email": str(body.email), "password": body.password.get_secret_value(), "email_confirm": True,
        "app_metadata": metadata,
        "user_metadata": {"full_name": body.full_name}
    })
    if response.is_error:
        code = response.json().get("error_code") if response.headers.get("content-type", "").startswith("application/json") else None
        if code in ("email_exists", "user_already_exists"):
            raise HTTPException(409, "Email sudah digunakan. Untuk memeriksa audit akun yang Anda buat, gunakan Periksa audit pada daftar akun.")
        if response.status_code == 422:
            raise HTTPException(422, "Email atau password ditolak oleh Supabase.")
    # Auth creates the profile in the same transaction through on_auth_user_created.
    uid = UUID(checked(response)["id"])
    if caller.role == "owner":
        return {"id": uid, "audit": "recorded"}
    if not await record_staff_creation(request.app.state.client, headers, caller.id, uid):
        return JSONResponse(status_code=202, content={
            "id": str(uid), "audit": "pending",
            "message": "Akun sudah dibuat. Profil staf atau Audit Log belum terkonfirmasi. Gunakan Periksa audit pada daftar akun."
        })
    return {"id": uid, "audit": "recorded"}


class StaffStatus(BaseModel):
    model_config = ConfigDict(extra="forbid")
    active: bool = Field(strict=True)


@app.get("/api/v1/users/inactive")
async def inactive_users(request: Request, caller: Caller, headers: Headers) -> list[UUID]:
    if caller.role not in ("admin", "owner"):
        raise HTTPException(403, "Daftar akun hanya untuk Admin dan Owner.")
    return database_result(await request.app.state.client.post("/rest/v1/rpc/inactive_staff_ids", headers=headers, json={}))


@app.post("/api/v1/users/{staff_id}/status")
async def set_staff_status(staff_id: UUID, request: Request, caller: Caller, headers: Headers, body: StaffStatus):
    service = admin_headers(caller)
    client = request.app.state.client
    target = checked(await client.get("/rest/v1/profiles", headers=headers,
                                      params={"select": "id,role", "id": f"eq.{staff_id}"}))
    if len(target) != 1 or (caller.role != "owner" and target[0]["role"] != "staf") or staff_id == caller.id:
        raise HTTPException(403, "Tidak boleh mengubah status akun ini.")
    data = {"disabled": not body.active, "modified_by": str(caller.id)}
    query = request.app.state.db.table("profiles").update(data).eq("id", str(staff_id))
    if caller.role != "owner":
        query = query.eq("role", "staf")
    if not (await query.execute()).data:
        raise HTTPException(403, "Akun tidak tersedia atau role berubah.")
    # Only owners may remove a legacy Auth ban. New blocks are enforced by the profile.
    if body.active and caller.role == "owner":
        checked(await client.put(f"/auth/v1/admin/users/{staff_id}", headers=service, json={"ban_duration": "none"}))
    return {"id": staff_id, "active": body.active, "audit": "recorded"}


class AccountEdit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: Name | None = None
    role: AccountRole | None = None


@app.patch("/api/v1/users/{user_id}")
async def edit_account(user_id: UUID, body: AccountEdit, caller: Caller, request: Request):
    if caller.role == "admin" and body.role not in (None, "staff"):
        raise HTTPException(403, "Admin hanya boleh mengelola staff.")
    values = body.model_dump(exclude_none=True)
    if not values:
        raise HTTPException(422, "Perubahan kosong.")
    if body.role == "staff":
        values["role"] = "staf"
    query = request.app.state.db.table("profiles").update({**values, "modified_by": str(caller.id)}).eq("id", str(user_id))
    if caller.role == "admin":
        query = query.eq("role", "staf")
    rows = (await query.execute()).data
    if not rows:
        raise HTTPException(403, "Tidak boleh mengelola akun ini.")
    return Profile.model_validate(rows[0])


@app.delete("/api/v1/users/{user_id}")
async def delete_account(user_id: UUID, caller: Caller, request: Request):
    if caller.id == user_id:
        raise HTTPException(403, "Tidak dapat menghapus akun sendiri.")
    checked(await request.app.state.client.delete(f"/auth/v1/admin/users/{user_id}", headers=admin_headers(caller)))
    return {"id": user_id}


@app.delete("/api/v1/products/{product_id}")
async def delete_product(product_id: UUID, request: Request, caller: Caller):
    rows = (await request.app.state.db.table("products").delete().eq("id", str(product_id)).execute()).data
    if not rows:
        raise HTTPException(404, "Produk tidak ditemukan.")
    return {"id": product_id}


@app.delete("/api/v1/audit-logs/{log_id}")
async def delete_audit(log_id: int, request: Request, caller: Caller):
    rows = (await request.app.state.db.table("audit_logs").delete().eq("id", log_id).execute()).data
    if not rows:
        raise HTTPException(404, "Log tidak ditemukan.")
    return {"id": log_id}


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["approve", "reject"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500), AfterValidator(plain_text)] = ""
    revision: int = Field(ge=0, strict=True)
    expected_total: Decimal = Field(ge=0)


def require(caller: Profile, *roles: str):
    if caller.role not in roles:
        raise HTTPException(403, "Peran akun Anda tidak memiliki akses.")


def database_result(response):
    """Teruskan pesan aturan bisnis dari fungsi database (raise exception)."""
    if response.is_error:
        body = response.json() if "json" in response.headers.get("content-type", "") else {}
        if body.get("code") in ("P0001", "PT409"):
            raise HTTPException(409, body["message"])
        raise HTTPException(502, "Database gagal memproses. Periksa dependency RPC dan schema cache.")
    return response.json()


app.include_router(agent_router)


@app.post("/api/v1/purchase-orders/{po_id}/decision")
async def decide(po_id: UUID, request: Request, caller: Caller, headers: Headers, body: Decision):
    require(caller, "owner")
    args = {"p_po": str(po_id), "p_approve": body.decision == "approve", "p_note": body.note,
            "p_expected_total": str(body.expected_total), "p_revision": body.revision}
    outcome = database_result(await request.app.state.client.post(
        "/rest/v1/rpc/decide_po_reviewed", headers=headers, json=args))
    return {"outcome": outcome}


@app.post("/api/v1/purchase-orders/{po_id}/refresh")
async def refresh(po_id: UUID, request: Request, caller: Caller, headers: Headers):
    require(caller, "owner")
    outcome = database_result(await request.app.state.client.post("/rest/v1/rpc/refresh_po", headers=headers,
                                                                 json={"p_po": str(po_id)}))
    return {"outcome": outcome}