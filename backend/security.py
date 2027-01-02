import os
from datetime import datetime, timezone
from typing import Annotated, Literal
from uuid import UUID

from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel

Role = Literal["owner", "admin", "staf"]
PROFILE_FIELDS = "id,full_name,role,created_at"


class Profile(BaseModel):
    id: UUID
    full_name: str | None
    role: Role
    created_at: str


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
    account = checked(identity)
    banned = account.get("banned_until")
    if account.get("is_disabled") is True or account.get("disabled") is True or account.get("deleted_at"):
        raise HTTPException(403, "Akun ini sudah dinonaktifkan.")
    if banned and datetime.fromisoformat(banned.replace("Z", "+00:00")) > datetime.now(timezone.utc):
        raise HTTPException(403, "Akun ini sudah dinonaktifkan.")
    uid = UUID(account["id"])
    profiles = checked(await client.get("/rest/v1/profiles", headers=headers,
                                        params={"select": PROFILE_FIELDS, "id": f"eq.{uid}"}))
    if len(profiles) != 1 or str(profiles[0].get("id")) != str(uid) or profiles[0]["role"] not in ("owner", "admin", "staf"):
        raise HTTPException(403, "Profil pengguna tidak tersedia.")
    return Profile.model_validate(profiles[0])


Caller = Annotated[Profile, Depends(current_profile)]