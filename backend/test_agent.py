"""Mock the Phase 5 HTTP boundary, including action and history authorization."""
import json
import os
import unittest
from unittest.mock import AsyncMock, patch
from uuid import UUID

import httpx
from fastapi.testclient import TestClient
from backend.agent import Instruction, candidate, resolve_goal
from backend.main import app

UID = "00000000-0000-4000-a000-000000000001"
OTHER = "00000000-0000-4000-a000-000000000002"
RUN = "00000000-0000-4000-a000-000000000009"
PID = "00000000-0000-4000-a000-000000000011"
SID = "00000000-0000-4000-a000-000000000022"
DRAFT = "00000000-0000-4000-a000-000000000033"


def evidence(**changes):
    row = {
        "product_id":PID, "supplier_id":SID, "name":"Beras", "sku":"A", "unit":"kg", "agent_unit_cost":"0.10",
        "inventory":{"stock":5,"min_stock":20}, "period_end":"2026-01-30",
        "demand":{"recorded_total":0}, "risk":{"category":"unknown"}, "forecast":{"daily":None},
        "expiry":{"expired_qty":0,"within_7_qty":1,"within_14_qty":0,"within_30_qty":0,"possible_stock_inconsistency":False},
        "quality_details":{"recommendation_eligible":False,"forecast_eligible":False,"recording_coverage":"coverage_unverified",
                           "observed_period_start":"2026-01-01","observed_days":30},
        "procurement":{"moq":12,"lead_time_days":3,"ordered_remaining":0,"draft_proposed":0,"approved_unordered":0},
    }
    row.update(changes)
    return row


class AgentTest(unittest.TestCase):
    def setUp(self):
        self.enterContext(patch.dict(os.environ,SUPABASE_URL="https://test.invalid",SUPABASE_ANON_KEY="public-test",
                                     AGENT_MOCK="true",STOCKPILOT_AGENT_DRAFT_ENABLED="false"))
        self.role, self.rows, self.drafts, self.calls = "admin", {}, [], []
        self.client = self.enterContext(TestClient(app))
        app.state.client = httpx.AsyncClient(base_url="https://test.invalid",transport=httpx.MockTransport(self.database))
        self.headers = {"Authorization":"Bearer session-fixture"}
        self.read = self.enterContext(patch("backend.agent.fetch_evidence",AsyncMock(
            return_value={"items":[evidence()],"total_products":1,"has_more":False})))
        self.enterContext(patch("backend.agent.analytics.procurement_report",AsyncMock(return_value={
            "created_from":"2026-01-01","created_through":"2026-01-30","orders":0,"statuses":{},
            "outstanding_approved_value":"0.00","products":[],"suppliers":[],"warnings":[],
        })))

    def database(self, request):
        path = request.url.path.removeprefix("/rest/v1/")
        self.assertEqual(request.headers["Authorization"],"Bearer session-fixture")
        self.calls.append((request.method,path))
        if path == "/auth/v1/user": return httpx.Response(200,json={"id":UID})
        if path == "profiles":
            return httpx.Response(200,json=[{"id":UID,"role":self.role,"full_name":"T","created_at":"2026-01-01"}])
        if path == "agent_runs" and request.method=="POST":
            data = json.loads(request.content)
            self.rows[data["id"]] = {**data,"created_at":"2026-01-01T00:00:00Z","status":"running"}
            return httpx.Response(201,json=[{"id":data["id"]}])
        if path == "agent_runs" and request.method=="PATCH":
            self.rows[request.url.params["id"].removeprefix("eq.")].update(json.loads(request.content))
            return httpx.Response(200,json=[{"id":request.url.params["id"].removeprefix("eq.")}])
        if path == "agent_runs":
            self.assertEqual(request.url.params["user_id"],"eq."+UID)
            if "id" in request.url.params:
                row=self.rows.get(request.url.params["id"].removeprefix("eq."))
                return httpx.Response(200,json=[row] if row else [])
            return httpx.Response(200,json=list(self.rows.values()))
        if path == "purchase_orders": return httpx.Response(200,json=self.drafts)
        if path == "rpc/confirm_agent_draft":
            args=json.loads(request.content)
            self.assertEqual(args["p_budget"],"2.00")
            self.assertEqual(args["p_items"][0]["quantity"],15)
            row={"id":DRAFT,"supplier_id":SID,"action_uuid":args["p_action"],"status":"draft","code":"PO-QA"}
            self.drafts.append(row)
            return httpx.Response(200,json=row)
        if path == "rpc/decide_po_reviewed": return httpx.Response(200,json="approved")
        raise AssertionError(path)

    def start(self, **options):
        return self.client.post("/api/v1/agent/runs",headers=self.headers,
                                json={"instruction":"Buat rencana pengadaan maksimal Rp2",**options})

    def confirm(self, run, **options):
        return self.client.post(f"/api/v1/agent/runs/{run}/draft",headers=self.headers,
                                json={"supplier_id":SID,"action_id":run,"confirm":True,**options})

    def test_run_creates_preview_without_business_write(self):
        response=self.start()
        self.assertEqual(response.status_code,201,response.text)
        run=response.json()
        self.assertEqual(run["result"]["estimate"],"1.50")
        self.assertEqual(run["result"]["suggestions"][0]["basis"],"minimum_stock_gap")
        self.assertEqual([step["status"] for step in run["result"]["plan"]],["completed","completed"])
        self.assertIsNone(run["result"]["findings"][0]["forecast_daily"])
        self.assertEqual(run["status"],"completed")
        self.assertFalse(any(path.startswith("rpc/") for _,path in self.calls))
        self.assertEqual(self.confirm(run["id"]).status_code,503)

    def test_revalidation_and_replay(self):
        run=self.start().json()["id"]
        changed=evidence(agent_unit_cost="0.11")
        with patch.dict(os.environ,STOCKPILOT_AGENT_DRAFT_ENABLED="true"):
            self.read.return_value={"items":[changed],"total_products":1,"has_more":False}
            self.assertEqual(self.confirm(run).status_code,409)
            self.assertEqual(self.confirm(run,confirm=False).status_code,422)
            self.assertEqual(self.confirm(run,action_id=OTHER).status_code,422)
            self.read.return_value={"items":[evidence()],"total_products":1,"has_more":False}
            first=self.confirm(run)
            self.assertEqual(first.status_code,200,first.text)
            self.assertEqual(self.confirm(run).json(),first.json())
            self.assertEqual(self.calls.count(("POST","rpc/confirm_agent_draft")),1)

    def test_guards_and_history_isolation(self):
        self.assertEqual(self.client.post("/api/v1/agent/runs",json={"instruction":"Analisis stok"}).status_code,401)
        self.role = "staf"
        self.assertEqual(self.start().status_code,403)
        self.assertEqual(self.client.get("/api/v1/agent/runs",headers=self.headers).status_code,403)
        self.role = "owner"
        self.rows[RUN]={"id":RUN,"user_id":OTHER}
        self.assertEqual(self.client.get(f"/api/v1/agent/runs/{RUN}",headers=self.headers).status_code,404)
        self.assertEqual(self.client.get("/api/v1/agent/runs",headers=self.headers).json()["runs"],[])
        self.assertEqual(self.start(instruction="api_key: private-credential").status_code,422)
        self.assertFalse(any(method=="POST" for method,path in self.calls if path=="agent_runs"))

    def test_only_owner_decides(self):
        url=f"/api/v1/purchase-orders/{RUN}/decision"
        body={"decision":"approve","expected_total":1,"revision":0}
        for self.role in ("admin","staf"):
            self.assertEqual(self.client.post(url,headers=self.headers,json=body).status_code,403)
        self.role="owner"
        self.assertEqual(self.client.post(url,headers=self.headers,json=body).json(),{"outcome":"approved"})

    def test_formula(self):
        item, reason=candidate(evidence())
        assert item is not None
        self.assertEqual(item.quantity,15)
        self.assertEqual(item.estimate,"1.50")
        self.assertIsNone(reason)
        row=evidence()
        for key in ("ordered_remaining","draft_proposed","approved_unordered"):
            row["procurement"][key]=1
            self.assertIsNotNone(candidate(row)[1])
            row["procurement"][key]=0
        self.assertIsNotNone(candidate(row,11)[1])

    def test_rate_limit_blocks_eleventh_message(self):
        for _ in range(10):
            self.assertEqual(self.start().status_code,201)
        self.assertEqual(self.start().status_code,429)
        self.assertEqual(len(self.rows),10)

    def test_ephemeral_analysis_does_not_write_history(self):
        response=self.start(persist=False,use_provider=False)
        self.assertEqual(response.status_code,201,response.text)
        self.assertFalse(response.json()["result"]["preview_available"])
        self.assertFalse(any(path=="agent_runs" for _,path in self.calls))

    def test_goal_context_budget_and_clarification(self):
        base, intent, budget, incomplete=resolve_goal(Instruction(instruction="Periksa stok habis"),None,[])
        self.assertEqual((base.scope,intent,budget,incomplete),("habis","habis",None,False))
        scoped, intent, budget, incomplete=resolve_goal(
            Instruction(instruction="Fokus pemasok pertama dan siapkan rencana maksimal Rp1,5 juta"),
            base,[UUID(SID)])
        self.assertEqual((scoped.supplier_id,scoped.scope,intent,str(budget),incomplete),(UUID(SID),"habis","planning","1500000.0",False))
        self.assertTrue(resolve_goal(Instruction(instruction="Buat rencana dengan budget"),None,[])[3])