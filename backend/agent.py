"""Phase 5 planning, bounded analytics tools and deterministic draft previews."""
import asyncio
import json
import os
import re
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, StringConstraints, TypeAdapter, ValidationError, model_validator

if __package__:
    from . import analytics
else:
    import analytics

MANAGERS = ("owner", "admin")
MAX_PRODUCTS = 40
MAX_STEPS = 5
READ_TIMEOUT = 11
RUN_TIMEOUT = 40
PROVIDER_TIMEOUT = 7
Money = Annotated[Decimal, Field(ge=0, max_digits=14, decimal_places=2)]
Scope = Literal["all", "habis", "rendah"]
Tool = Literal["inventory", "recorded_revenue", "procurement", "movements"]
READ_TOOLS = ("inventory", "recorded_revenue", "procurement", "movements")
CREDENTIAL = re.compile(
    r"(?i)(?:\bbearer\s+\S+|\b(?:password|kata\s+sandi|secret|api[_ -]?key|service[_ -]?role|"
    r"access[_ -]?token|refresh[_ -]?token)\s*[:=]\s*\S+|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\bsk-[\w-]{12,})"
)


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RequestedLine(StrictModel):
    product_id: UUID
    quantity: Annotated[int, Field(strict=True, ge=1, le=100000)]


class Instruction(StrictModel):
    instruction: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=1000)]
    budget: Money | None = None
    days: Literal[7, 14, 30, 60, 90] | None = None
    product: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] | None = None
    supplier_id: UUID | None = None
    supplier: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)] | None = None
    follow_up_run_id: UUID | None = None
    items: list[RequestedLine] = Field(default_factory=list, max_length=20)
    persist: bool = True
    use_provider: bool = True

    @model_validator(mode="after")
    def check_input(self):
        if any(CREDENTIAL.search(value) for value in (self.instruction, self.product or "", self.supplier or "")):
            raise ValueError("Hapus kredensial dari instruksi.")
        if len({line.product_id for line in self.items}) != len(self.items):
            raise ValueError("Produk pilihan tidak boleh duplikat.")
        return self


class Context(StrictModel):
    days: Literal[7, 14, 30, 60, 90] = 30
    product: Annotated[str, StringConstraints(max_length=120)] | None = None
    supplier_id: UUID | None = None
    scope: Scope = "all"


class Finding(BaseModel):
    product_id: UUID
    name: str
    sku: str
    unit: str
    stock: int
    minimum: int
    status: Literal["habis", "rendah", "aman"]
    expired_units: int
    near_expiry_units: int
    batch_mismatch: bool
    recorded_units: int
    observed_start: str | None
    observed_days: int
    period_end: str
    forecast_eligible: bool
    forecast_daily: str | None
    predictive_risk: str
    coverage_verified: bool
    supplier_id: UUID | None
    supplier_name: str | None = None
    configured_lead_days: int | None = None
    ordered_remaining: int
    draft_quantity: int
    approved_unordered: int


class Candidate(BaseModel):
    product_id: UUID
    name: str
    supplier_id: UUID
    basis: Literal["minimum_stock_gap", "user_quantity", "eligible_forecast"]
    stock: int
    minimum: int
    moq: int
    quantity: int
    unit_cost: str
    estimate: str


class Held(BaseModel):
    product_id: UUID | None = None
    reason: str


class Step(BaseModel):
    id: int
    tool: Tool
    objective: str
    depends_on: list[int] = Field(default_factory=list)
    status: Literal["planned", "completed", "failed", "skipped"] = "planned"
    summary: str = ""


class Movement(BaseModel):
    product_id: UUID
    type: Literal["in", "out", "adjustment"]
    qty: int
    created_at: str


class ProcurementOverview(BaseModel):
    created_from: str
    created_through: str
    orders: int
    statuses: dict[str, int]
    outstanding_approved_value: str


class Result(BaseModel):
    actor_role: Literal["owner", "admin"]
    context: Context
    intent: str
    plan: list[Step]
    findings: list[Finding] = Field(default_factory=list)
    suggestions: list[Candidate] = Field(default_factory=list)
    held: list[Held] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    budget: str | None = None
    estimate: str | None = None
    preview_available: bool = False
    matched_products: int | None = None
    inventory_valuation: str | None = None
    suppliers: list[analytics.SupplierOrderSummary] = Field(default_factory=list)
    supplier_names: dict[UUID, str] = Field(default_factory=dict)
    movements: list[Movement] = Field(default_factory=list)
    movement_total: int | None = None
    revenue: analytics.RevenueReport | None = None
    procurement: ProcurementOverview | None = None
    summary: str = ""


def money(amount: Decimal) -> str:
    return format(amount.quantize(Decimal("0.01")), "f")


def resolve_goal(body: Instruction, previous: Context | None, supplier_order: list[UUID]) -> tuple[Context, str, Decimal | None, bool]:
    text = body.instruction.lower()
    context = previous.model_copy() if previous is not None else Context()
    days = re.search(r"\b(7|14|30|60|90)\s+hari\b", text)
    context.days = body.days or (int(days[1]) if days else context.days)
    product = re.search(r"\b(?:sku|produk)\s*:\s*([^\n;,]{1,120})", body.instruction, re.I)
    context.product = body.product or (product[1].strip() if product else context.product)
    first_supplier = bool(re.search(r"\b(?:supplier|pemasok)\s+pertama\b", text))
    if body.supplier_id:
        context.supplier_id = body.supplier_id
    elif first_supplier and supplier_order:
        context.supplier_id = supplier_order[0]
    if "prioritaskan" not in text and re.search(r"\b(?:stok\s+habis|out.of.stock)\b", text):
        context.scope = "habis"
    elif re.search(r"\b(?:stok\s+rendah|low.stock)\b", text):
        context.scope = "rendah"
    elif re.search(r"\b(?:semua produk|seluruh stok)\b", text):
        context.scope = "all"

    budget = body.budget
    budget_match = re.search(
        r"(?i)(?:\brp\.?\s*|\b(?:maksimal|anggaran|budget)\s+)"
        r"(\d{1,3}(?:\.\d{3}){1,3}|\d{1,12})(?:,(\d{1,2}))?\s*(juta|ribu)?(?![\d.,])",
        body.instruction)
    if budget is None and budget_match:
        whole, fraction, scale = budget_match.groups()
        budget = Decimal(whole.replace(".", "") + ("." + fraction if fraction else ""))
        budget *= {"juta": 1_000_000, "ribu": 1_000, None: 1}[scale]
        if budget > Decimal("999999999999.99"):
            budget = None
    wants_budget = body.budget is not None or bool(re.search(r"\b(?:budget|anggaran|maksimal)\b|\brp[\s.\d-]", text))
    named_constraint = re.search(r"\b(?:supplier|pemasok)\s*:|\b(?:khusus|dari|untuk)\s+(?:supplier|pemasok)\s+",text)
    incomplete = (wants_budget and budget is None) or (first_supplier and not supplier_order and not body.supplier_id) or bool(
        (body.supplier or named_constraint) and not body.supplier_id)
    if body.items or wants_budget or re.search(r"\b(?:rencana|draft|belanja|restok|reorder|pesan ulang)\b", text):
        intent = "planning"
    elif re.search(r"\b(?:revenue|pendapatan|omzet)\b", text):
        intent = "revenue"
    elif re.search(r"\b(?:supplier|pemasok|pengadaan|penerimaan|outstanding|po)\b", text):
        intent = "procurement"
    elif re.search(r"\b(?:pergerakan|mutasi)\b", text):
        intent = "movements"
    elif re.search(r"\b(?:penjualan|performa|kinerja)\b", text):
        intent = "sales"
    elif re.search(r"\b(?:expiry|kedaluwarsa|kadaluarsa|expired)\b", text):
        intent = "expiry"
    elif re.search(r"\b(?:forecast|coverage|prediksi|kualitas data)\b", text):
        intent = "quality"
    elif context.scope != "all":
        intent = context.scope
    else:
        intent = "inventory"
    return context, intent, budget, incomplete


def provider_mode() -> str | None:
    if os.getenv("AGENT_MOCK", "").lower() == "true":
        return "simulasi"
    return "llm" if os.getenv("LLM_API_KEY") and os.getenv("LLM_MODEL") else None


def action_enabled() -> bool:
    return os.getenv("STOCKPILOT_AGENT_DRAFT_ENABLED", "").lower() == "true"


class ProviderPlan(StrictModel):
    tools: list[Tool] = Field(min_length=1, max_length=3)


def provider_payload(instruction: str, model: str) -> dict:
    return {
        "model": model,
        "messages": [
            {"role": "system", "content": "Anda adalah perencana analisis StockPilot. Pahami instruksi bahasa Indonesia dan pilih hanya alat baca yang relevan. Panggil select_analyses tepat satu kali. Jangan mengarang data atau memberi instruksi tindakan tulis."},
            {"role": "user", "content": instruction},
        ],
        "tools": [{"type": "function", "function": {
            "name": "select_analyses", "description": "Select useful read-only analytics.",
            "parameters": ProviderPlan.model_json_schema(),
        }}],
        "tool_choice": "auto",
    }


def parse_provider_plan(payload: object) -> tuple[list[Tool], str]:
    if not isinstance(payload, dict) or not isinstance(payload.get("choices"), list) or not payload["choices"]:
        return [], "MISSING_CHOICES"
    choice = payload["choices"][0]
    if not isinstance(choice, dict) or not isinstance(choice.get("message"), dict):
        return [], "MISSING_MESSAGE"
    message = choice["message"]
    if not isinstance(message.get("tool_calls"), list) or not message["tool_calls"]:
        return [], "PLAIN_TEXT" if isinstance(message.get("content"), str) and message["content"].strip() else "MISSING_TOOL_CALLS"
    calls = message["tool_calls"]
    if len(calls) != 1:
        return [], "UNEXPECTED_TOOL_COUNT"
    call = calls[0]
    function = call.get("function") if isinstance(call, dict) else None
    if not isinstance(function, dict) or function.get("name") != "select_analyses":
        return [], "INCORRECT_FUNCTION"
    raw = function.get("arguments")
    if not isinstance(raw, str) or len(raw) > 2000:
        return [], "INVALID_ARGUMENTS"
    try:
        arguments = json.loads(raw)
    except (ValueError, TypeError):
        return [], "INVALID_JSON"
    if isinstance(arguments, dict) and isinstance(arguments.get("tools"), list):
        if any(isinstance(tool, str) and tool not in READ_TOOLS for tool in arguments["tools"]):
            return [], "UNSUPPORTED_TOOL"
    try:
        plan = ProviderPlan.model_validate(arguments)
    except ValidationError:
        return [], "SCHEMA_VALIDATION"
    return list(dict.fromkeys(plan.tools)), "VALID_PLAN"


async def provider_tools(client: httpx.AsyncClient, instruction: str) -> list[Tool]:
    """Only a tool plan is accepted. Evidence, prices, credentials and results stay server-side."""
    root = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
    # Accept the Gemini API origin as well as its full documented OpenAI-compatible base URL.
    # Google's compatibility endpoint is /v1beta/openai/chat/completions.
    if root == "https://generativelanguage.googleapis.com":
        root += "/v1beta/openai"
    elif root == "https://generativelanguage.googleapis.com/v1beta":
        root += "/openai"
    payload = provider_payload(instruction, os.environ["LLM_MODEL"])
    for attempt in range(2):
        try:
            async with asyncio.timeout(PROVIDER_TIMEOUT):
                response = await client.post(
                    f"{root}/chat/completions", headers={"Authorization": "Bearer " + os.environ["LLM_API_KEY"]},
                    json=payload,
                )
        except (httpx.TransportError, TimeoutError):
            if not attempt:
                continue
            return []
        if response.status_code in (429, 500, 502, 503, 504) and not attempt:
            continue
        if response.is_error or len(response.content) > 16384:
            return []
        try:
            tools, _ = parse_provider_plan(response.json())
            return tools
        except ValueError:
            return []

    return []


def make_plan(intent: str, provider: list[Tool]) -> list[Step]:
    tools = ["inventory"]
    if intent == "movements":
        tools.append("movements")
    if intent in ("revenue", "sales"):
        tools.append("recorded_revenue")
    if intent in ("procurement", "planning"):
        tools.append("procurement")
    tools.extend(tool for tool in provider if tool in READ_TOOLS and tool not in tools)
    labels = {
        "inventory": "Periksa stok, expiry, penjualan tercatat dan dasar prediksi.",
        "recorded_revenue": "Ringkas pendapatan tercatat pada periode yang dipilih.",
        "procurement": "Periksa PO terbuka dan penerimaan pemasok pada periode yang dipilih.",
        "movements": "Periksa pergerakan stok pada produk yang teramati.",
    }
    return [Step(id=i, tool=tool, objective=labels[tool], depends_on=[1] if tool=="movements" else []) for i, tool in enumerate(tools[:MAX_STEPS], 1)]


def summarize_result(result: Result) -> str:
    """Answer in plain Indonesian using only the evidence collected by the tools."""
    parts: list[str] = []
    if result.findings:
        attention = [row for row in result.findings if row.status != "aman"]
        parts.append(f"Saya memeriksa {len(result.findings)} produk. {len(attention)} produk perlu diperhatikan.")
        if attention:
            examples = [f"{row.name}: stok {row.stock} {row.unit}, batas minimum {row.minimum}" for row in attention[:5]]
            suffix = f" dan {len(attention) - 5} produk lainnya" if len(attention) > 5 else ""
            parts.append("Prioritas stok: " + "; ".join(examples) + suffix + ".")
        expired = [row for row in result.findings if row.expired_units or row.near_expiry_units]
        if expired:
            examples = [f"{row.name} (kedaluwarsa {row.expired_units}, mendekati {row.near_expiry_units})" for row in expired[:5]]
            suffix = f"; dan {len(expired) - 5} produk lainnya" if len(expired) > 5 else ""
            parts.append("Periksa batch: " + "; ".join(examples) + suffix + ".")
        elif result.intent in ("inventory", "expiry", "planning"):
            parts.append("Tidak ada batch kedaluwarsa atau mendekati kedaluwarsa pada produk yang diperiksa.")
    if result.revenue:
        parts.append(f"Penjualan tercatat selama {result.context.days} hari: Rp{result.revenue.total} dari {result.revenue.recorded_transactions} transaksi.")
    if result.movement_total is not None:
        parts.append(f"Pergerakan stok: {result.movement_total} catatan dalam {result.context.days} hari; {len(result.movements)} ditampilkan.")
    if result.procurement:
        parts.append(f"Pengadaan: {result.procurement.orders} PO pada periode {result.procurement.created_from} sampai {result.procurement.created_through}. Nilai sisa yang disetujui Rp{result.procurement.outstanding_approved_value}.")
    if result.suggestions:
        parts.append(f"Preview pengadaan memuat {len(result.suggestions)} item dengan estimasi Rp{result.estimate or '0,00'}. Preview belum menyimpan draft.")
    if result.held:
        suffix = "; dan catatan lain" if len(result.held) > 4 else ""
        parts.append("Perlu tindak lanjut: " + "; ".join(row.reason for row in result.held[:4]) + suffix + ".")
    if result.warnings:
        parts.extend(result.warnings[:3])
    return "\n".join(parts) if parts else "Saya belum mendapat data yang cukup untuk menyimpulkan hasil. Coba sebutkan produk atau periode yang ingin diperiksa."


def candidate(row: dict, requested: int | None = None) -> tuple[Candidate | None, str | None]:
    procure = row.get("procurement") or {}
    inventory = row["inventory"]
    stock, minimum = inventory["stock"], inventory["min_stock"]
    if not row.get("supplier_id") or procure.get("moq") is None or procure.get("lead_time_days") is None:
        return None, "Data pemasok atau MOQ belum tersedia."
    if procure["ordered_remaining"]:
        return None, "Masih ada pesanan berjalan. ETA belum diketahui."
    if procure["draft_proposed"] or procure["approved_unordered"]:
        return None, "Produk sudah ada pada draft atau PO yang belum dipesan."
    moq = procure["moq"]
    basis = "minimum_stock_gap"
    if requested is not None:
        quantity, basis = requested, "user_quantity"
    elif row["quality_details"]["recommendation_eligible"] and procure["recommended_quantity"] is not None:
        quantity, basis = procure["recommended_quantity"], "eligible_forecast"
    elif stock < minimum:
        quantity = max(minimum - stock, moq)
    else:
        return None, None
    if quantity == 0 and basis == "eligible_forecast":
        return None, None
    if not moq <= quantity <= 100000:
        return None, "Kuantitas di luar batas atau di bawah MOQ."
    price = row.get("agent_unit_cost")
    if price is None:
        return None, "Harga pembelian tidak tersedia."
    amount = MoneyAdapter.validate_python(price)
    return Candidate(product_id=row["product_id"], name=row["name"][:150], supplier_id=row["supplier_id"],
        basis=basis, stock=stock, minimum=minimum, moq=moq, quantity=quantity,
        unit_cost=money(amount), estimate=money(amount*quantity)), None


MoneyAdapter = TypeAdapter(Money)


def evaluate_candidates(rows: list[dict], requested: dict, budget: Decimal | None) -> tuple[list[Candidate], list[Held]]:
    eligible, held = [], []
    seen = set()
    for row in rows:
        pid = UUID(row["product_id"])
        if requested and pid not in requested:
            continue
        seen.add(pid)
        pick, problem = candidate(row, requested.get(pid))
        if pick:
            eligible.append(pick)
        elif problem:
            held.append(Held(product_id=pid, reason=problem))
    for pid in requested.keys() - seen:
        held.append(Held(product_id=pid, reason="Produk tidak ditemukan pada cakupan yang dipilih."))
    eligible.sort(key=lambda row:(row.stock != 0, row.stock-row.minimum, str(row.product_id)))
    selected, total = [], Decimal(0)
    for row in eligible:
        cost = Decimal(row.estimate)
        if budget is not None and total + cost > budget:
            held.append(Held(product_id=row.product_id, reason="Melebihi sisa anggaran untuk kuantitas ini."))
        elif len(selected) >= 20:
            held.append(Held(product_id=row.product_id, reason="Batas 20 item dalam satu preview."))
        else:
            selected.append(row)
            total += cost
    return selected, held


def project(row: dict) -> Finding:
    quality, expiry, procurement = row["quality_details"], row["expiry"], row.get("procurement", {})
    stock, minimum = row["inventory"]["stock"], row["inventory"]["min_stock"]
    return Finding(
        product_id=row["product_id"], name=row["name"][:150], sku=row["sku"][:80], unit=row["unit"][:40],
        stock=stock, minimum=minimum, status=analytics.classify_stock(stock, minimum),
        expired_units=expiry["expired_qty"], near_expiry_units=sum(expiry[k] for k in ("within_7_qty","within_14_qty","within_30_qty")),
        batch_mismatch=expiry["possible_stock_inconsistency"], recorded_units=row["demand"]["recorded_total"],
        observed_start=quality["observed_period_start"], observed_days=quality["observed_days"], period_end=row["period_end"],
        forecast_eligible=quality["forecast_eligible"], forecast_daily=row["forecast"]["daily"], predictive_risk=row["risk"]["category"],
        coverage_verified=quality["recording_coverage"]=="verified_history", supplier_id=row["supplier_id"],
        supplier_name=(row.get("agent_supplier_name") or "")[:120] or None,
        configured_lead_days=procurement.get("lead_time_days"), ordered_remaining=procurement.get("ordered_remaining",0),
        draft_quantity=procurement.get("draft_proposed",0), approved_unordered=procurement.get("approved_unordered",0),
    )


async def fetch_evidence(request, caller, headers, context: Context, ids: list[UUID] | None = None):
    return await analytics.fetch(
        request, headers, caller, context.days, 14, MAX_PRODUCTS, 0,
        q=context.product or "", supplier_id=context.supplier_id,
        stock_status=context.scope if context.scope != "all" and not ids else None,
        product_ids=ids, include_agent_cost=True,
    )


async def execute(request, caller, headers, body: Instruction, previous: Context | None = None,
                  supplier_order: list[UUID] | None = None) -> Result:
    if caller.role not in MANAGERS:
        raise HTTPException(403, "Agen hanya untuk Owner atau Admin.")
    async with asyncio.timeout(RUN_TIMEOUT):
        match = re.search(r"\b(?:pemasok|supplier)\s*:\s*([^\n;,]{1,120})",body.instruction,re.I)
        supplier_name = body.supplier or (match[1].strip() if match else None)
        if supplier_name and not body.supplier_id:
            try:
                async with asyncio.timeout(READ_TIMEOUT):
                    suppliers,total=await analytics.counted_page(request,headers,"suppliers",{
                        "select":"id","name":"eq."+supplier_name,"order":"id.asc","offset":0,"limit":2})
                    if total==1 and len(suppliers)==1:
                        body=body.model_copy(update={"supplier_id":UUID(suppliers[0]["id"])})
            except (HTTPException,httpx.HTTPError,TimeoutError,ValueError,KeyError):
                pass
        context, intent, budget, incomplete = resolve_goal(body, previous, supplier_order or [])
        result = Result(actor_role=caller.role,context=context,intent=intent,plan=[],
                        budget=money(budget) if budget is not None else None)
        rows = []
        choices = []
        if body.use_provider and provider_mode() == "llm":
            choices = await provider_tools(request.app.state.llm, body.instruction)
            if not choices:
                result.warnings.append("Planner AI tidak tersedia. Agen memakai rencana tetap.")
        result.plan = make_plan(intent, choices)
        has_supplier_reference = supplier_name or "pemasok pertama" in body.instruction.lower() or "supplier pertama" in body.instruction.lower()
        for step in result.plan:
            if incomplete and has_supplier_reference and not body.supplier_id and not (
                supplier_order and context.supplier_id and not supplier_name
            ):
                step.status = "skipped"
                step.summary = "Pilih pemasok yang tepat sebelum mengambil hasil."
                continue
            if step.depends_on and any(result.plan[i-1].status!="completed" for i in step.depends_on):
                step.status = "skipped"
                step.summary = "Bukti produk belum tersedia."
                continue
            try:
                async with asyncio.timeout(READ_TIMEOUT):
                    if step.tool == "inventory":
                        page = await fetch_evidence(request, caller, headers, context, [line.product_id for line in body.items] or None)
                        rows = page["items"]
                        findings = [project(row) for row in rows]
                        if intent == "expiry":
                            findings.sort(key=lambda row:(-(row.expired_units+row.near_expiry_units),str(row.product_id)))
                        elif intent == "sales":
                            findings.sort(key=lambda row:(-row.recorded_units,str(row.product_id)))
                        else:
                            findings.sort(key=lambda row:(row.stock!=0,row.stock-row.minimum,str(row.product_id)))
                        result.inventory_valuation = money(sum(
                            (Decimal(str(row["procurement"]["inventory_value"])) for row in rows
                             if "inventory_value" in row.get("procurement",{})), Decimal(0))) if rows and all(
                                "inventory_value" in row.get("procurement",{}) for row in rows) else None
                        result.findings = findings
                        result.matched_products = page["total_products"]
                        if page["has_more"]:
                            result.warnings.append("Analisis menampilkan maksimal 40 produk. Persempit cakupan untuk preview pengadaan.")
                        step.summary = f"{len(rows)} produk diperiksa."
                    elif step.tool == "recorded_revenue":
                        report = await analytics.revenue(request,caller,headers,days=context.days)
                        result.revenue = analytics.RevenueReport.model_validate(report)
                        step.summary = f"{result.revenue.recorded_transactions} transaksi tercatat."
                    elif step.tool == "movements":
                        params = {"select":"product_id,type,qty,created_at", "offset":0, "limit":20,
                                  "order":"created_at.desc,id.desc"}
                        today=analytics.datetime.now(analytics.JAKARTA).date()
                        start,end,_=analytics.analytics_period(context.days,today,completed=False)
                        analytics.add_dates(params,"created_at",start,end,True)
                        if rows:
                            params["product_id"]="in.("+",".join(str(UUID(row["product_id"])) for row in rows)+")"
                            movements,total=await analytics.counted_page(request,headers,"stock_movements",params)
                        else:
                            movements,total=[],0
                        result.movements=[Movement.model_validate(row) for row in movements]
                        result.movement_total=total
                        step.summary=f"{len(movements)} dari {total} pergerakan dalam cakupan selama {context.days} hari."
                    else:
                        report = await analytics.procurement_report(request,caller,headers,days=context.days,supplier_id=context.supplier_id)
                        summary = analytics.ProcurementReport.model_validate(report)
                        result.procurement = ProcurementOverview(
                            created_from=summary.created_from.isoformat(),created_through=summary.created_through.isoformat(),
                            orders=summary.orders,statuses=summary.statuses,outstanding_approved_value=summary.outstanding_approved_value)
                        result.suppliers = [row for row in summary.suppliers
                                            if row.supplier_id and (not context.supplier_id or context.supplier_id==row.supplier_id)][:20]
                        step.summary = f"{report['orders']} PO dalam periode."
                        supplier_ids = [str(row.supplier_id) for row in result.suppliers]
                        if supplier_ids:
                            try:
                                names=await analytics.read_bounded(request,headers,"suppliers",{
                                    "select":"id,name","id":"in.("+",".join(supplier_ids)+")","order":"id.asc"},cap=20)
                                result.supplier_names={UUID(row["id"]):str(row["name"])[:120] for row in names
                                                       if str(row["id"]) in supplier_ids}
                            except (HTTPException,httpx.HTTPError,ValueError,KeyError):
                                result.warnings.append("Nama pemasok tidak dapat dimuat untuk periode ini.")
                step.status = "completed"
            except (HTTPException, httpx.HTTPError, TimeoutError, ValueError, KeyError, TypeError):
                if step.tool == "inventory":
                    rows = []
                step.status = "failed"
                step.summary = "Data tidak dapat diverifikasi. Langkah lain yang independen tetap diperiksa."
        if intent == "planning":
            if incomplete:
                result.held.append(Held(reason="Sebutkan angka anggaran atau pilih pemasok yang dimaksud."))
            elif not rows or result.matched_products != len(rows):
                result.held.append(Held(reason="Persempit pilihan produk atau muat ulang bukti sebelum menyiapkan draft."))
            else:
                result.suggestions, result.held = evaluate_candidates(rows, {line.product_id:line.quantity for line in body.items},budget)
                if result.suggestions:
                    result.estimate = money(sum((Decimal(row.estimate) for row in result.suggestions), Decimal(0)))
                    result.preview_available = not (body.items and result.held)
    if not any(row.coverage_verified for row in result.findings):
        result.warnings.append("Cakupan penjualan belum terverifikasi. Selisih stok minimum adalah indikasi operasional.")
    if incomplete and intent!="planning":
        result.held.append(Held(reason="Pemasok belum dapat dipastikan. Gunakan format pemasok: Nama Pemasok."))
    result.summary = summarize_result(result)
    return result
