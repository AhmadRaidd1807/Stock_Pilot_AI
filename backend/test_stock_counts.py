"""Exercise the real query builder against an in-memory HTTP transport."""
import json
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from postgrest import AsyncPostgrestClient

from backend.main import app
from backend.security import Profile, current_profile, caller_headers

USER = "00000000-0000-4000-8000-000000000001"
PRODUCT = "00000000-0000-4000-8000-000000000002"
BODY = dict(product_id=PRODUCT, expected_stock=5, physical_stock=0, reason="Hitung ulang")
BASE = "/api/v1/stock-counts"


class CountSecurity(unittest.TestCase):
    def setUp(self):
        self.role = "staf"
        self.assigned = True
        self.calls = []
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        app.dependency_overrides[current_profile] = lambda: Profile(
            id=USER, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {}
        self.addCleanup(app.dependency_overrides.clear)
        http = httpx.AsyncClient(transport=httpx.MockTransport(self.respond))
        self.enterContext(patch.object(app.state, "db", AsyncPostgrestClient(
            "https://fixture.invalid/rest/v1", http_client=http), create=True))

    def respond(self, request):
        self.calls.append(request)
        if request.url.path.endswith("stock_assignments"):
            self.assertEqual(request.url.params["staff_id"], "eq." + USER)
            self.assertEqual(request.url.params["product_id"], "eq." + PRODUCT)
            return httpx.Response(200, json=[{"id": PRODUCT}] if self.assigned else [])
        if request.url.path.endswith("profiles"):
            self.assertEqual(request.url.params["role"], "eq.staf")
            return httpx.Response(200, json=[])
        return httpx.Response(200, json=[json.loads(request.content)])

    def test_assignment_and_server_identity(self):
        self.assigned = False
        self.assertEqual(self.client.post(BASE, json=BODY).status_code, 403)
        self.assertEqual(len(self.calls), 1)
        self.assigned = True
        before = datetime.now(timezone.utc)
        response = self.client.post(BASE, json=BODY)
        self.assertEqual(response.status_code, 201)
        row = response.json()
        self.assertEqual(row["submitted_by"], USER)
        self.assertEqual(row["submitted_role"], "staf")
        self.assertGreaterEqual(datetime.fromisoformat(row["submitted_at"]), before)
        self.assertEqual(row["physical_stock"], 0)

    def test_reject_untrusted_fields_and_types(self):
        for field, value in [("role","owner"), ("submitted_by", USER), ("timestamp","now"),
                             ("physical_stock",-1), ("physical_stock",True), ("physical_stock","4"),
                             ("reason"," "), ("reason","<script>"), ("reason","&lt;img&gt;")]:
            self.assertEqual(self.client.post(BASE, json={**BODY,field:value}).status_code,422)
        self.assertFalse(self.calls)

    def test_decision_and_history(self):
        path = BASE + "/" + PRODUCT + "/decision"
        self.assertEqual(self.client.get(BASE).status_code,403)
        self.assertEqual(self.client.post(path,json={"decision":"approved"}).status_code,403)
        self.role = "admin"
        self.assertEqual(self.client.post(path,json={"decision":"approved","reviewed_by":USER}).status_code,422)
        self.assertFalse(self.calls)
        result = self.client.post(path,json={"decision":"approved"}).json()
        self.assertEqual(result["reviewed_role"], "admin")
        self.assertEqual(result["reviewed_by"], USER)
        self.assertEqual(self.calls[-1].url.params["status"], "eq.pending")

    def test_admin_target_filter_and_forbidden_actions(self):
        self.role = "admin"
        path = "/api/v1/users/" + PRODUCT
        for role in ("admin","owner"):
            self.assertEqual(self.client.patch(path,json={"role":role}).status_code,403)
        self.assertEqual(self.client.delete(path).status_code,403)
        self.assertEqual(self.client.delete("/api/v1/audit-logs/1").status_code,403)
        self.assertFalse(self.calls)
        self.assertEqual(self.client.patch(path,json={"full_name":"QA"}).status_code,403)
        self.assertEqual(len(self.calls),1)
