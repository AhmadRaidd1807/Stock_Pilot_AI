import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from datetime import datetime, timezone
from uuid import UUID

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, EmailStr, Field, SecretStr, StringConstraints

try:
    from backend import agent
except ImportError:  # Saat di-build sebagai service Vercel dengan root "backend"
    import agent

load_dotenv(Path(__file__).with_name(".env.local"))
Role = Literal["owner", "admin", "staf"]
PROFILE_FIELDS = "id,full_name,role,created_at"


class Profile(BaseModel):
    id: UUID
    full_name: str | None
    role: Role
    created_at: str


class StaffAccount(BaseModel):
    model_config = ConfigDict(extra="forbid")
    full_name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
    email: EmailStr
    password: SecretStr = Field(min_length=12, max_length=72)


@asynccontextmanager
async def lifespan(app: FastAPI):
    url = os.environ["SUPABASE_URL"].rstrip("/")
    if not url.startswith("https://") or not os.getenv("SUPABASE_ANON_KEY"):
        raise RuntimeError("Periksa konfigurasi Supabase backend.")
    async with httpx.AsyncClient(base_url=url, timeout=12) as client, httpx.AsyncClient(timeout=45) as llm:
        app.state.client = client
        app.state.llm = llm
        yield


app = FastAPI(title="StockPilot AI", version="1.0", lifespan=lifespan)
frontend_origin = os.getenv("FRONTEND_ORIGIN", "http://localhost:5173").strip().rstrip("/")
local_origins = ["http://localhost:5173", "http://127.0.0.1:5173"]
allowed_origins = local_origins if frontend_origin in local_origins else [frontend_origin]
app.add_middleware(CORSMiddleware, allow_origins=allowed_origins,
                   allow_methods=["GET", "POST"], allow_headers=["Authorization", "Content-Type"])


@app.exception_handler(RequestValidationError)
async def invalid_input(request, error):
    return JSONResponse({"detail": "Periksa nama, email, password dan parameter permintaan."}, status_code=422)


@app.exception_handler(httpx.RequestError)
async def unavailable(request, error):
    return JSONResponse({"detail": "Koneksi Supabase terputus. Periksa daftar akun sebelum mencoba lagi."}, status_code=503)


def checked(response):
    if response.is_error:
        raise HTTPException(502, "Supabase gagal memproses permintaan.")
    return response.json()


async def caller_headers(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))]):
    if not credentials:
        raise HTTPException(401, "Sesi diperlukan.")
    return {"apikey": os.environ["SUPABASE_ANON_KEY"], "Authorization": f"Bearer {credentials.credentials}"}


Headers = Annotated[dict, Depends(caller_headers)]


async def current_profile(request: Request, headers: Headers) -> Profile:
    client = request.app.state.client
    identity = await client.get("/auth/v1/user", headers=headers)
    if identity.status_code in (401, 403):
        raise HTTPException(401, "Sesi tidak valid.")
    uid = UUID(checked(identity)["id"])
    profiles = checked(await client.get("/rest/v1/profiles", headers=headers,
                                        params={"select": PROFILE_FIELDS, "id": f"eq.{uid}"}))
    if len(profiles) != 1 or profiles[0]["role"] not in ("owner", "admin", "staf"):
        raise HTTPException(403, "Profil pengguna tidak tersedia.")
    return Profile.model_validate(profiles[0])


Caller = Annotated[Profile, Depends(current_profile)]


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
    if caller.role != "admin":
        raise HTTPException(403, "Hanya Admin dapat mengelola pembuatan akun staf.")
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
    headers = admin_headers(caller)
    if not await record_staff_creation(request.app.state.client, headers, caller.id, staff_id):
        raise HTTPException(409, "Audit belum terkonfirmasi. Periksa koneksi, migration, profil staf dan Admin pembuat.")
    return {"id": staff_id, "audit": "recorded"}


@app.post("/api/v1/users", status_code=201)
async def create_staff(request: Request, caller: Caller, body: StaffAccount):
    headers = admin_headers(caller)
    response = await request.app.state.client.post("/auth/v1/admin/users", headers=headers, json={
        "email": str(body.email), "password": body.password.get_secret_value(), "email_confirm": True,
        "app_metadata": {"stockpilot_staff_creator": str(caller.id)},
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
    if not await record_staff_creation(request.app.state.client, headers, caller.id, uid):
        return JSONResponse(status_code=202, content={
            "id": str(uid), "audit": "pending",
            "message": "Akun sudah dibuat. Profil staf atau Audit Log belum terkonfirmasi. Gunakan Periksa audit pada daftar akun."
        })
    return {"id": uid, "audit": "recorded"}


class Instruction(BaseModel):
    model_config = ConfigDict(extra="forbid")
    instruction: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000)]


class Decision(BaseModel):
    model_config = ConfigDict(extra="forbid")
    decision: Literal["approve", "reject"]
    note: Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)] = ""
    expected_total: float = Field(ge=0)


def require(caller: Profile, *roles: str):
    if caller.role not in roles:
        raise HTTPException(403, "Peran akun Anda tidak memiliki akses.")


def database_result(response):
    """Teruskan pesan aturan bisnis dari fungsi database (raise exception)."""
    if response.is_error:
        body = response.json() if "json" in response.headers.get("content-type", "") else {}
        if body.get("code") == "P0001":
            raise HTTPException(409, body["message"])
        raise HTTPException(502, "Database gagal memproses. Pastikan migration 004 sudah dijalankan.")
    return response.json()


RUN_FIELDS = "id,instruction,mode,status,plan,steps,answer,created_at"


@app.get("/api/v1/agent/runs")
async def agent_runs(request: Request, caller: Caller, headers: Headers):
    require(caller, "owner", "admin")
    runs = database_result(await request.app.state.client.get("/rest/v1/agent_runs", headers=headers, params={
        "select": RUN_FIELDS, "order": "created_at.desc", "limit": 10}))
    return {"mode": agent.mode(), "runs": runs}


@app.post("/api/v1/agent/runs", status_code=201)
async def start_run(request: Request, caller: Caller, headers: Headers, body: Instruction):
    require(caller, "owner", "admin")
    mode = agent.mode()
    if not mode:
        raise HTTPException(503, "Agen AI belum dikonfigurasi. Isi LLM_API_KEY dan LLM_MODEL di backend.")
    client = request.app.state.client
    returning = {**headers, "Prefer": "return=representation"}
    run = database_result(await client.post("/rest/v1/agent_runs", headers=returning,
                                            json={"instruction": body.instruction, "mode": mode}))[0]
    box = agent.Toolbox(client, headers, run["id"])
    try:
        if mode == "llm":
            answer = await agent.run_llm(request.app.state.llm, box, body.instruction)
        else:
            answer = await agent.run_simulation(box, body.instruction)
        status = "waiting_approval" if box.drafts else "completed"
    except (agent.ToolError, httpx.RequestError, KeyError, IndexError, ValueError) as error:
        status = "failed"
        answer = str(error) if isinstance(error, agent.ToolError) else "Layanan AI atau database tidak merespons."
        if box.drafts:
            answer += " Draft yang sudah dibuat tetap menunggu persetujuan."
    finished = {"status": status, "plan": box.plan, "steps": box.steps, "answer": answer,
                "finished_at": datetime.now(timezone.utc).isoformat()}
    database_result(await client.patch("/rest/v1/agent_runs", headers=returning,
                                       params={"id": f"eq.{run['id']}"}, json=finished))
    return {**run, **finished}


@app.get("/api/v1/purchase-orders")
async def purchase_orders(request: Request, caller: Caller, headers: Headers):
    require(caller, "owner", "admin")
    return database_result(await request.app.state.client.get("/rest/v1/purchase_orders", headers=headers, params={
        "select": "id,code,status,reason,created_by_ai,created_at,decided_at,needs_review,review_note,decision_note,"
                  "suppliers(name),purchase_order_items(id,qty,unit_cost,products(name,unit))",
        "order": "created_at.desc", "limit": 100}))


@app.post("/api/v1/purchase-orders/{po_id}/decision")
async def decide(po_id: UUID, request: Request, caller: Caller, headers: Headers, body: Decision):
    require(caller, "owner")
    outcome = database_result(await request.app.state.client.post("/rest/v1/rpc/decide_po", headers=headers, json={
        "p_po": str(po_id), "p_approve": body.decision == "approve", "p_note": body.note,
        "p_expected_total": body.expected_total}))
    return {"outcome": outcome}


@app.post("/api/v1/purchase-orders/{po_id}/refresh")
async def refresh(po_id: UUID, request: Request, caller: Caller, headers: Headers):
    require(caller, "owner")
    outcome = database_result(await request.app.state.client.post("/rest/v1/rpc/refresh_po", headers=headers,
                                                                 json={"p_po": str(po_id)}))
    return {"outcome": outcome}
