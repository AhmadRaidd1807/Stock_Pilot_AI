"""Authenticated Phase 5 entry points and the explicit draft confirmation boundary."""
from datetime import datetime, timezone
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID, uuid4

import httpx
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, Field, StrictBool, ValidationError, field_validator

if __package__:
    from . import agent
    from .security import Caller, Headers
else:
    import agent
    from security import Caller, Headers

router = APIRouter(prefix="/api/v1/agent", tags=["agent"])
RUN_COLUMNS = "id,user_id,instruction,mode,status,plan,steps,answer,created_at,finished_at"


class Run(BaseModel):
    id: UUID
    instruction: str
    mode: Literal["llm", "simulasi"]
    status: Literal["running", "waiting_approval", "completed", "failed"]
    created_at: datetime
    finished_at: datetime | None = None
    answer: str | None = None
    plan: list[str] = Field(default_factory=list)
    steps: list[dict] = Field(default_factory=list)
    result: agent.Result | None = None
    drafts: list["Draft"] = Field(default_factory=list)
    title: str | None = None


class Draft(BaseModel):
    id: UUID
    code: str
    supplier_id: UUID
    status: Literal["draft", "approved", "rejected"]
    action_uuid: UUID | None = None


class History(BaseModel):
    mode: Literal["llm", "simulasi"]
    draft_enabled: bool
    runs: list[Run]


class Confirmation(agent.StrictModel):
    supplier_id: UUID
    action_id: UUID
    confirm: StrictBool

    @field_validator("confirm")
    @classmethod
    def explicit_confirmation(cls, value):
        if value is not True:
            raise ValueError("Konfirmasi harus diberikan secara eksplisit.")
        return value


def manager(caller):
    if caller.role not in agent.MANAGERS:
        raise HTTPException(403, "Agen hanya untuk Owner atau Admin.")


async def database(request, headers, method, path, **kwargs):
    try:
        response = await request.app.state.client.request(method, "/rest/v1/" + path, headers=headers, **kwargs)
    except httpx.HTTPError:
        raise HTTPException(503, "Status database belum diketahui. Periksa riwayat sebelum mengulangi.") from None
    if response.is_error:
        try:
            code = response.json().get("code")
        except (ValueError, AttributeError):
            code = None
        if code in ("PT409", "23505"):
            raise HTTPException(409, "Data atau draft sudah berubah. Tinjau kembali.")
        if code in ("PGRST205", "42P01") and path.startswith("agent_run_metadata"):
            raise HTTPException(503, "Metadata riwayat belum tersedia. Terapkan migrasi 017_agent_run_metadata.sql.")
        if code == "42501":
            raise HTTPException(403, "Database menolak otorisasi tindakan ini.")
        if code == "PGRST202":
            raise HTTPException(503, "RPC konfirmasi draft belum tersedia.")
        raise HTTPException(502, "Database tidak dapat memproses tugas agen.")
    try:
        return response.json()
    except ValueError:
        raise HTTPException(502, "Respons database tidak valid.") from None


def public_run(row) -> Run:
    steps, structured = [], None
    entries = row.get("steps")
    for item in entries[:12] if isinstance(entries,list) else []:
        if not isinstance(item, dict):
            continue
        if item.get("tool") == "structured_result":
            try:
                structured = agent.Result.model_validate(item["result"])
            except (KeyError, ValidationError):
                continue
        elif {"tool", "summary", "ok"} <= item.keys():
            steps.append({"tool": str(item["tool"])[:80], "summary": str(item["summary"])[:300], "ok": item["ok"] is True})
    clean = {**row, "steps": steps, "result": structured}
    visible = (clean.get("instruction"),clean.get("answer"),clean.get("plan"),clean.get("steps"))
    if any(agent.CREDENTIAL.search(str(value or "")) for value in visible):
        clean["instruction"] = "Riwayat tugas disembunyikan karena memuat data sensitif."
        clean["answer"] = None
        clean["steps"] = []
        clean["plan"] = []
        clean["result"] = None
    return Run.model_validate(clean)


async def owned_run(run_id, request, caller, headers):
    manager(caller)
    rows = await database(request, headers,"GET","agent_runs",params={
        "select":RUN_COLUMNS,"user_id":f"eq.{caller.id}","id":f"eq.{run_id}","limit":1})
    if not isinstance(rows,list) or not rows or str(rows[0].get("user_id")) != str(caller.id):
        raise HTTPException(404,"Riwayat tugas tidak ditemukan.")
    run = public_run(rows[0])
    if run.result and run.result.actor_role != caller.role:
        raise HTTPException(404,"Riwayat tugas tidak ditemukan untuk peran ini.")
    return run


async def related_drafts(request, headers, run_id) -> list[Draft]:
    fields = "id,code,supplier_id,status"
    if agent.action_enabled():
        fields += ",action_uuid"
    rows = await database(request,headers,"GET","purchase_orders",params={
        "select":fields,"run_id":f"eq.{run_id}","order":"id.asc","limit":21})
    if not isinstance(rows,list) or len(rows)>20:
        raise HTTPException(502,"Riwayat draft melampaui cakupan tugas.")
    return [Draft.model_validate(x) for x in rows if x.get("supplier_id")]


async def run_metadata(request, headers, user_id, run_ids):
    if not run_ids:
        return {}
    rows = await database(request, headers, "GET", "agent_run_metadata", params={
        "select": "run_id,title,archived_at", "user_id": f"eq.{user_id}",
        "run_id": "in.({})".format(",".join(str(value) for value in run_ids)), "limit": 30})
    return {str(row["run_id"]): row for row in rows if str(row.get("user_id", user_id)) == str(user_id)}


async def optional_run_metadata(request, headers, user_id, run_ids):
    try:
        return await run_metadata(request, headers, user_id, run_ids)
    except HTTPException as error:
        if error.status_code == 503 and "migrasi 017_agent_run_metadata.sql" in str(error.detail):
            return {}
        raise


async def attach_metadata(request, headers, user_id, runs):
    metadata = await optional_run_metadata(request, headers, user_id, [run.id for run in runs])
    visible = []
    for run in runs:
        item = metadata.get(str(run.id), {})
        if item.get("archived_at") is None:
            run.title = item.get("title") or run.instruction
            visible.append(run)
    return visible


@router.get("/runs", response_model=History)
async def history(request: Request, caller: Caller, headers: Headers,
                  limit: Annotated[int, Query(ge=1, le=30)] = 10,
                  offset: Annotated[int, Query(ge=0, le=500)] = 0):
    manager(caller)
    rows = await database(request,headers,"GET","agent_runs",params={
        "select":RUN_COLUMNS,"user_id":f"eq.{caller.id}","order":"created_at.desc,id.desc","limit":limit,"offset":offset})
    runs = [public_run(row) for row in rows if str(row.get("user_id"))==str(caller.id)]
    runs = await attach_metadata(request, headers, caller.id, runs)
    return History(mode=agent.provider_mode() or "simulasi",draft_enabled=agent.action_enabled(),
                   runs=[run for run in runs if not run.result or run.result.actor_role==caller.role])


@router.get("/runs/{run_id}", response_model=Run)
async def detail(run_id: UUID, request: Request, caller: Caller, headers: Headers):
    run = await owned_run(run_id,request,caller,headers)
    metadata = await optional_run_metadata(request, headers, caller.id, [run.id])
    item = metadata.get(str(run.id), {})
    if item.get("archived_at") is not None:
        raise HTTPException(404,"Riwayat tugas tidak ditemukan.")
    run.title = item.get("title") or run.instruction
    run.drafts = await related_drafts(request,headers,run_id)
    return run


class RenameRun(BaseModel):
    title: str = Field(min_length=1, max_length=80, strip_whitespace=True)


@router.patch("/runs/{run_id}/title", response_model=Run)
async def rename_run(run_id: UUID, body: RenameRun, request: Request, caller: Caller, headers: Headers):
    await owned_run(run_id, request, caller, headers)
    await database(request, {**headers, "Prefer": "resolution=merge-duplicates,return=minimal"}, "POST", "agent_run_metadata",
                   params={"on_conflict": "run_id"}, json={"run_id": str(run_id), "user_id": str(caller.id), "title": body.title})
    run = await owned_run(run_id, request, caller, headers)
    run.title = body.title
    run.drafts = await related_drafts(request, headers, run_id)
    return run


@router.delete("/runs/{run_id}", status_code=204)
async def archive_run(run_id: UUID, request: Request, caller: Caller, headers: Headers):
    await owned_run(run_id, request, caller, headers)
    await database(request, {**headers, "Prefer": "resolution=merge-duplicates,return=minimal"}, "POST", "agent_run_metadata",
                   params={"on_conflict": "run_id"}, json={"run_id": str(run_id), "user_id": str(caller.id), "archived_at": datetime.now(timezone.utc).isoformat()})


@router.post("/runs", status_code=201, response_model=Run)
async def start(request: Request, caller: Caller, headers: Headers, body: agent.Instruction):
    manager(caller)
    previous, supplier_order = None, []
    if body.follow_up_run_id:
        prior = await owned_run(body.follow_up_run_id,request,caller,headers)
        if prior.result and prior.status in ("completed","waiting_approval"):
            previous = prior.result.context
            supplier_order = [row.supplier_id for row in prior.result.suppliers if row.supplier_id]
        else:
            raise HTTPException(409, "Tugas sebelumnya belum memiliki konteks yang dapat digunakan.")
    mode = (agent.provider_mode() if body.use_provider else None) or "simulasi"
    now = datetime.now(timezone.utc)
    run = Run(id=uuid4(),instruction=body.instruction,mode=mode,status="running",created_at=now)
    if body.persist:
        created = await database(request,{**headers,"Prefer":"return=representation"},"POST","agent_runs",json={
            "id":str(run.id),"user_id":str(caller.id),"instruction":run.instruction,"mode":mode},params={"select":"id"})
        if created != [{"id":str(run.id)}]:
            raise HTTPException(502,"Riwayat awal agen tidak dapat diverifikasi.")
    try:
        run.result = await agent.execute(request,caller,headers,body,previous,supplier_order)
        run.status = "completed" if any(s.status=="completed" for s in run.result.plan) else "failed"
        run.answer = run.result.summary
        run.plan = [step.objective for step in run.result.plan]
        run.steps = [{"tool":s.tool,"summary":s.summary,"ok":s.status=="completed"} for s in run.result.plan]
        if not body.persist:
            run.result.preview_available = False
    except (TimeoutError, httpx.HTTPError, ValidationError, ValueError, KeyError, TypeError):
        run.status = "failed"
        run.answer = "Analisis berhenti sebelum bukti lengkap tersedia. Mulai analisis baru."
    run.finished_at = datetime.now(timezone.utc)
    if body.persist:
        stored = list(run.steps)
        if run.result:
            stored.append({"tool":"structured_result","result":run.result.model_dump(mode="json")})
        updated = await database(request,{**headers,"Prefer":"return=representation"},"PATCH","agent_runs",
                       params={"id":f"eq.{run.id}","user_id":f"eq.{caller.id}","select":"id"},
                       json={"status":run.status,"answer":run.answer,"plan":run.plan,
                             "steps":stored,"finished_at":run.finished_at.isoformat()})
        if updated != [{"id":str(run.id)}]:
            raise HTTPException(502,"Hasil akhir agen tidak dapat disimpan.")
    return run


@router.post("/runs/{run_id}/draft", response_model=Draft)
async def confirm_draft(run_id: UUID, body: Confirmation, request: Request, caller: Caller, headers: Headers):
    manager(caller)
    if not agent.action_enabled():
        raise HTTPException(503,"Penyimpanan draft agen menunggu verifikasi migration.")
    if body.action_id != run_id:
        raise HTTPException(422,"Identitas konfirmasi tidak cocok dengan tugas.")
    run = await owned_run(run_id,request,caller,headers)
    for draft in await related_drafts(request,headers,run_id):
        if draft.supplier_id == body.supplier_id:
            if draft.action_uuid == body.action_id:
                return draft
            raise HTTPException(409,"Draft untuk tugas dan pemasok ini sudah tersedia.")
    if run.status not in ("completed","waiting_approval") or not run.result or not run.result.preview_available:
        raise HTTPException(409,"Tugas ini belum memiliki preview yang siap ditinjau.")
    selection = [row for row in run.result.suggestions if row.supplier_id==body.supplier_id]
    if any(row.basis=="eligible_forecast" for row in selection):
        raise HTTPException(409,"Draft berbasis prediksi memerlukan validasi coverage.")
    if not 1 <= len(selection) <= 20 or len({row.product_id for row in selection}) != len(selection):
        raise HTTPException(409,"Pilihan draft tidak valid.")
    if run.result.budget is not None:
        budget = agent.MoneyAdapter.validate_python(run.result.budget)
        if sum((Decimal(row.estimate) for row in run.result.suggestions), Decimal(0)) > budget:
            raise HTTPException(409,"Preview melampaui anggaran.")
    else:
        budget = None
    try:
        page = await agent.fetch_evidence(request,caller,headers,run.result.context,[row.product_id for row in selection])
        rows = {UUID(row["product_id"]):row for row in page["items"]}
        for old in selection:
            current, _ = agent.candidate(rows[old.product_id],old.quantity if old.basis=="user_quantity" else None)
            if current != old:
                raise HTTPException(409,"Stok, harga, pemasok, MOQ atau pesanan berubah. Buat preview baru.")
    except KeyError:
        raise HTTPException(409,"Produk atau bukti terbaru tidak tersedia. Buat preview baru.") from None
    data = await database(request,headers,"POST","rpc/confirm_agent_draft",json={
        "p_run":str(run_id),"p_supplier":str(body.supplier_id),"p_action":str(body.action_id),
        "p_budget":str(budget) if budget is not None else None,
        "p_items":[row.model_dump(mode="json",exclude={"name","supplier_id","estimate"}) for row in selection],
    })
    return Draft.model_validate(data)
