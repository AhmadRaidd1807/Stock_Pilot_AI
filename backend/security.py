import os
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, field_validator, field_serializer
import hashlib
import re
import html
import hmac

Role = Literal["owner", "admin", "staf"]
PROFILE_FIELDS = "id,full_name,role,created_at"


class Profile(BaseModel):
    id: UUID
    full_name: str | None
    role: Role
    created_at: str

    @field_validator("role", mode="before")
    @classmethod
    def normalize(cls, role):
        return "staf" if role == "staff" else role

    @field_serializer("role")
    def external_role(self, role):
        return "staff" if role == "staf" else role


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
    if identity.status_code in (400, 401, 403, 422):
        raise HTTPException(401, "Sesi tidak valid.")
    account = checked(identity)
    banned = account.get("banned_until")
    if banned and datetime.fromisoformat(banned.replace("Z", "+00:00")) > datetime.now(timezone.utc):
        raise HTTPException(403, "Akun ini sudah dinonaktifkan.")
    uid = UUID(account["id"])
    profiles = checked(await client.get("/rest/v1/profiles", headers=headers,
                                        params={"select": PROFILE_FIELDS + ",disabled", "id": f"eq.{uid}"}))
    if len(profiles) != 1 or profiles[0].get("disabled") or profiles[0]["id"] != str(uid) or profiles[0]["role"] not in ("owner", "admin", "staf", "staff"):
        raise HTTPException(403, "Profil pengguna tidak tersedia.")
    return Profile.model_validate(profiles[0])


Caller = Annotated[Profile, Depends(current_profile)]
def plain_text(value):
    if isinstance(value, str):
        decoded = html.unescape(html.unescape(value))
        if re.search(r"[<>\x00-\x08\x0b\x0c\x0e-\x1f]|(?:javascript|vbscript)\s*:|data\s*:\s*text/html", decoded, re.I):
            raise ValueError("Masukkan teks biasa.")
    return value


async def authorize(request: Request, caller: Caller):
    route = request.scope["route"].name
    if caller.role == "staf" and route not in {
        "me", "list_products", "detail_products", "lookup_identifier", "submit_count"
    }:
        raise HTTPException(403, "Akses staf hanya untuk tugas opname.")
    if caller.role != "owner" and route in {
        "report_data", "revenue", "procurement_report", "delete_account",
        "delete_product", "delete_audit"
    }:
        raise HTTPException(403, "Akses khusus owner.")


def backend_gate(db, key):
    # Only the digest is stored. The derived header never goes to Auth or the LLM.
    proof = hmac.new(key.encode(), b"stockpilot-postgrest-v1", "sha256").hexdigest()
    ready = False

    async def attach(request):
        nonlocal ready
        if not request.url.path.startswith("/rest/v1/"):
            return
        if not ready:
            if not key:
                raise HTTPException(503, "Kunci backend belum tersedia.")
            await db.table("backend_gate").upsert({
                "id": 1, "digest": hashlib.sha256(proof.encode()).hexdigest()
            }).execute()
            ready = True
        request.headers["x-stockpilot-backend"] = proof
    return attach
