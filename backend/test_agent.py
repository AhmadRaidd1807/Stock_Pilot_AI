"""Tes agen dan approval. Semua HTTP keluar memakai MockTransport."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.agent import recommend
from backend.main import app

UID = "00000000-0000-4000-a000-000000000001"
RUN = "00000000-0000-4000-a000-000000000009"
PRODUCT = {"id": "p1", "sku": "A", "name": "Minyak", "unit": "pcs", "stock": 5, "min_stock": 20, "buy_price": 1000,
           "supplier_id": "s1", "suppliers": {"name": "CV A", "lead_time_days": 3, "moq": 12}}


def call(name, args, number):
    return {"id": f"c{number}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}


class AgentTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, SUPABASE_URL="https://test.invalid", SUPABASE_ANON_KEY="public-test",
                         LLM_API_KEY="test", LLM_MODEL="test-model", AGENT_MOCK="false", LLM_BASE_URL="https://llm.invalid")
        env.start()
        self.addCleanup(env.stop)
        self.outstanding = []
        self.role, self.turns, self.rpc = "admin", [], []
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        app.state.client = httpx.AsyncClient(base_url="https://test.invalid", transport=httpx.MockTransport(self.database))
        app.state.llm = httpx.AsyncClient(transport=httpx.MockTransport(self.model))
        self.headers = {"Authorization": "Bearer session-fixture"}

    def model(self, request):
        return httpx.Response(200, json={"choices": [{"message": self.turns.pop(0)}]}) if self.turns else httpx.Response(500)

    def database(self, request):
        path = request.url.path.removeprefix("/rest/v1/")
        self.assertEqual(request.headers["Authorization"], "Bearer session-fixture")
        if path == "/auth/v1/user":
            return httpx.Response(200, json={"id": UID})
        if path == "profiles":
            return httpx.Response(200, json=[{"id": UID, "role": self.role, "full_name": "T", "created_at": "2026-01-01"}])
        if path == "products":
            return httpx.Response(200, json=[PRODUCT])
        if path == "po_outstanding":
            return httpx.Response(200, json=self.outstanding)
        if path == "sales":
            return httpx.Response(200, json=[])
        if path == "agent_runs":
            return httpx.Response(201, json=[{"id": RUN, "instruction": "x", "mode": "llm"}])
        self.rpc.append((path, json.loads(request.content)))
        if path == "rpc/decide_po_reviewed" and self.role != "owner":
            raise AssertionError("approval tidak boleh sampai ke database")
        return httpx.Response(200, json="approved" if path == "rpc/decide_po_reviewed" else "PO-1")

    def start(self):
        return self.client.post("/api/v1/agent/runs", headers=self.headers, json={"instruction": "buat draft PO"})

    def test_llm_loop_creates_draft(self):
        self.turns = [
            {"role": "assistant", "tool_calls": [call("make_plan", {"steps": ["cek"]}, 1)]},
            {"role": "assistant", "tool_calls": [call("calculate_reorder_recommendation", {"horizon_days": 7}, 2),
                                                 call("create_purchase_order_draft", {}, 3)]},
            {"role": "assistant", "content": "Draft dibuat."},
        ]
        result = self.start().json()
        self.assertEqual((result["status"], result["plan"]), ("waiting_approval", ["cek"]))
        self.assertEqual(self.rpc, [("rpc/create_po_draft", {"p_run": RUN, "p_supplier": "s1", "p_reason": self.rpc[0][1]["p_reason"],
                                                             "p_items": [{"product_id": "p1", "qty": 35}]})])

    def test_confirmed_supply_and_unplaced_orders(self):
        def run():
            self.turns = [
                {"role":"assistant","tool_calls":[call("calculate_reorder_recommendation",{},1),
                                                  call("create_purchase_order_draft",{},2)]},
                {"role":"assistant","content":"Selesai."}]
            return self.start().json()
        self.outstanding = [{"product_id":"p1","remaining":10,"proposed":0,"awaiting_order":0}]
        self.assertEqual(run()["status"],"waiting_approval")
        self.assertEqual(self.rpc[0][1]["p_items"][0]["qty"],25)
        for stage in ("proposed","awaiting_order"):
            self.rpc.clear()
            self.outstanding = [{"product_id":"p1","remaining":0,"proposed":0,"awaiting_order":0,stage:5}]
            self.assertEqual(run()["status"],"completed")
            self.assertFalse(self.rpc)

    def test_guards(self):
        self.turns = [
            {"role": "assistant", "tool_calls": [call("decide_po", {}, 1), call("create_purchase_order_draft", {}, 2),
                                                 call("calculate_reorder_recommendation", {"horizon_days": 999}, 3)]},
            {"role": "assistant", "content": "Tidak bisa."},
        ]
        result = self.start().json()
        self.assertEqual([s["ok"] for s in result["steps"]], [False, False, False])
        self.assertEqual((result["status"], self.rpc), ("completed", []))
        self.assertEqual(self.start().json()["status"], "failed")  # LLM mati
        self.role = "staf"
        self.assertEqual(self.start().status_code, 403)

    def test_only_owner_decides(self):
        url = f"/api/v1/purchase-orders/{RUN}/decision"
        body = {"decision": "approve", "expected_total": 1, "revision": 0}
        for role in ("admin", "staf"):
            self.role = role
            self.assertEqual(self.client.post(url, headers=self.headers, json=body).status_code, 403)
        self.role = "owner"
        self.assertEqual(self.client.post(url, headers=self.headers, json=body).json(), {"outcome": "approved"})

    def test_formula(self):
        self.assertEqual(recommend([PRODUCT], {"p1": 150}, {}, 7)[0]["qty"], 65)  # 5/hari x 10 + 20 - 5
        self.assertEqual(recommend([PRODUCT], {}, {"p1": 100}, 7), [])
        self.assertEqual(recommend([{**PRODUCT, "stock": 100}], {}, {}, 7), [])


if __name__ == "__main__":
    unittest.main()
