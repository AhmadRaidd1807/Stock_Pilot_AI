"""HTTP contract tests. The upstream here is an HTTPX mock, not PostgreSQL."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.main import app
from backend.security import Profile, current_profile

UID = "00000000-0000-4000-8000-000000000001"
BASE = "/api/v1/purchase-orders"
LINE = {"product_id": UID, "qty": 3, "unit_cost": "0.10"}
DRAFT = {"supplier_id": UID, "reason": "Stok minimum", "items": [LINE]}
RECEIPT = {"item_id": UID, "request_id": UID, "qty": 1, "batch_id": UID}


class ProcurementTest(unittest.TestCase):
    def setUp(self):
        self.role, self.result, self.status, self.requests = "admin", UID, 200, []
        self.enterContext(patch.dict(os.environ, SUPABASE_URL="https://fixture.invalid", SUPABASE_ANON_KEY="public"))
        self.client = self.enterContext(TestClient(app))
        app.dependency_overrides[current_profile] = lambda: Profile(id=UID, role=self.role, full_name="QA", created_at="")
        self.addCleanup(app.dependency_overrides.clear)
        app.state.client = httpx.AsyncClient(base_url="https://fixture.invalid", transport=httpx.MockTransport(self.db))
        self.headers = {"Authorization": "Bearer local-fixture"}

    def db(self, req):
        self.assertEqual(req.headers["authorization"], self.headers["Authorization"])
        self.requests.append(req)
        return httpx.Response(self.status, json=self.result)

    def call(self, method, path="", body=None):
        return self.client.request(method, BASE + path, json=body, headers=self.headers)

    def test_draft_edit_and_roles(self):
        for role in ("owner", "admin"):
            self.role = role
            self.assertEqual(self.call("POST", body=DRAFT).status_code, 201)
            self.assertEqual(json.loads(self.requests[-1].content)["p_items"], [LINE])
            self.assertEqual(self.call("PATCH", "/"+UID, {**DRAFT, "revision": 3}).status_code, 200)
            self.assertEqual(json.loads(self.requests[-1].content)["p_revision"], 3)
        self.role = "staf"
        self.requests.clear()
        for method, path, body in [("GET","",None), ("POST","",DRAFT), ("POST",f"/{UID}/order",None),
                                   ("POST",f"/{UID}/receipts",RECEIPT)]:
            self.assertEqual(self.call(method,path,body).status_code,403)
        self.assertFalse(self.requests)
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get(BASE).status_code,401)

    def test_validation(self):
        for line in [{**LINE,"qty":0}, {**LINE,"qty":0.5}, {**LINE,"unit_cost":"0.001"},
                     {**LINE,"unit_cost":"-1"}, {**LINE,"product_id":"invalid"}]:
            self.assertEqual(self.call("POST",body={**DRAFT,"items":[line]}).status_code,422)
        for patch in [{"supplier_id":"invalid"},{"actor_id":UID},{"items":[]},{"items":[LINE,LINE]}]:
            self.assertEqual(self.call("POST",body={**DRAFT,**patch}).status_code,422)
        self.assertFalse(self.requests)

    def test_list_detail_total_history(self):
        self.result = [{"id":UID,"purchase_order_items":[{"id":UID,"qty":100000,"cost_text":"999999999999.99","received":2}],
                        "po_history":[{"id":UID,"item_id":UID,"qty":2}]}]
        row = self.call("GET","?limit=10&offset=20&status=approved&start=2026-01-01&end=2026-01-31&supplier_id="+UID).json()[0]
        self.assertEqual(row["total"],"99999999999999000.00")
        self.assertEqual(row["purchase_order_items"][0]["remaining"],99998)
        params = self.requests[-1].url.params
        self.assertEqual((params["limit"],params["offset"],params["status"]),("10","20","eq.approved"))
        self.assertIn("+07:00",params["and"])
        self.assertEqual(self.call("GET","/"+UID).json()["purchase_order_items"][0]["po_receipts"][0]["qty"],2)
        self.result = []
        self.assertEqual(self.call("GET","/"+UID).status_code,404)

    def test_receiving_contract_and_conflicts(self):
        path = f"/{UID}/receipts"
        self.assertEqual(self.call("POST",f"/{UID}/order").status_code,200)
        for _ in range(2):
            self.assertEqual(self.call("POST",path,RECEIPT).status_code,200)
            self.assertEqual(self.requests[-1].url.path,"/rest/v1/rpc/receive_po_item")
            self.assertEqual(json.loads(self.requests[-1].content)["p_request"],UID)
        self.status,self.result = 409,{"code":"PT409"}
        self.assertEqual(self.call("POST",path,RECEIPT).status_code,409)
        self.assertEqual(self.call("POST",path,{**RECEIPT,"qty":0}).status_code,422)

    def test_reviewed_decision(self):
        self.role = "owner"
        body = {"decision":"reject","note":"Tunda","expected_total":"12.30","revision":2}
        self.result = "rejected"
        self.assertEqual(self.call("POST",f"/{UID}/decision",body).json(),{"outcome":"rejected"})
        self.assertEqual(self.requests[-1].url.path,"/rest/v1/rpc/decide_po_reviewed")
        self.assertEqual(json.loads(self.requests[-1].content)["p_expected_total"],"12.30")

    def test_decision_revision_required_and_roles(self):
        path = f"/{UID}/decision"
        body = {"decision": "approve", "expected_total": "12.30", "revision": 2}
        self.role = "owner"
        for invalid in ({k:v for k,v in body.items() if k != "revision"},
                        {**body, "revision": None}, {**body, "revision": -1},
                        {**body, "revision": "2"}):
            self.assertEqual(self.call("POST", path, invalid).status_code, 422)
        self.assertFalse(self.requests)
        for role in ("admin", "staf"):
            self.role = role
            for decision in ("approve", "reject"):
                self.assertEqual(self.call("POST", path, {**body, "decision": decision}).status_code, 403)
        self.assertFalse(self.requests)
        self.role = "owner"
        self.result = "approved"
        self.assertEqual(self.call("POST", path, body).json(), {"outcome": "approved"})
        self.assertEqual(json.loads(self.requests[-1].content)["p_revision"], 2)
        self.status, self.result = 409, {"code": "PT409", "message": "Versi draft berubah"}
        self.assertEqual(self.call("POST", path, body).status_code, 409)

    def test_reports_and_schedule_contract(self):
        self.result = []
        for path in ("products","sales","stock-movements","schedules"):
            self.assertEqual(self.client.get("/api/v1/"+path+"?limit=100",headers=self.headers).json(),[])
        self.result = [{"id":UID}]
        self.client.post("/api/v1/schedules/"+UID+"/run",headers=self.headers).raise_for_status()
        self.assertTrue(self.requests[-1].url.path.endswith("/rpc/automation_run_now"))
        self.assertEqual(json.loads(self.requests[-1].content),{"p_schedule":UID})