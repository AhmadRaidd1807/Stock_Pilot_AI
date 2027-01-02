"""Local API integration tests. All upstream HTTP traffic uses MockTransport."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend.main import app

UID = "00000000-0000-4000-a000-000000000001"
STAFF_ID = "00000000-0000-4000-a000-000000000002"
BODY = {"email": "staff@example.org", "password": "local-fixture-only", "full_name": "Staff Test"}


class AccountsTest(unittest.TestCase):
    def setUp(self):
        env = patch.dict(os.environ, SUPABASE_URL="https://test.invalid", SUPABASE_ANON_KEY="public-test",
                         SUPABASE_SERVICE_ROLE_KEY="sb_secret_test")
        env.start()
        self.addCleanup(env.stop)
        self.role = "admin"
        self.creations = 0
        self.profile = True
        self.audit_available = True
        self.audit_rows = []
        self.client = TestClient(app)
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)
        upstream = httpx.AsyncClient(base_url="https://test.invalid", transport=httpx.MockTransport(self.respond))
        app.state.client = upstream
        self.headers = {"Authorization": "Bearer session-fixture"}

    def respond(self, request):
        if request.url.path == "/auth/v1/admin/users":
            self.assertEqual(json.loads(request.content)["app_metadata"], {"stockpilot_staff_creator": UID, **({"stockpilot_role": "staf"} if self.role=="owner" else {})})
            self.assertEqual(request.headers["apikey"], "sb_secret_test")
            self.assertEqual(json.loads(request.content)["user_metadata"], {"full_name": "Staff Test"})
            self.creations += 1
            if self.creations > 1:
                return httpx.Response(422, json={"error_code": "email_exists"})
            return httpx.Response(200, json={"id": STAFF_ID})
        if request.url.path == "/rest/v1/rpc/record_staff_creation":
            self.assertEqual(request.headers["apikey"], "sb_secret_test")
            args = json.loads(request.content)
            self.assertEqual(args, {"p_actor": UID, "p_staff": STAFF_ID})
            if not self.audit_available:
                return httpx.Response(503)
            if not self.audit_rows:
                self.audit_rows.append({"id": 1, "actor_id": UID, "entity": STAFF_ID,
                                        "action": "STAFF_ACCOUNT_CREATED", "result": "success"})
            return httpx.Response(200, json=True)
        self.assertEqual(request.headers["apikey"], "public-test")
        if request.url.path == "/auth/v1/user":
            if request.headers["Authorization"] != "Bearer session-fixture":
                return httpx.Response(401)
            return httpx.Response(200, json={"id": UID})
        if request.url.path == "/rest/v1/audit_logs":
            self.assertEqual(request.headers["Authorization"], "Bearer session-fixture")
            self.assertEqual(request.url.params["order"], "created_at.desc,id.desc")
            if "action" in request.url.params:
                self.assertEqual(request.url.params["action"], "eq.STAFF_ACCOUNT_CREATED")
                self.assertEqual(request.url.params["result"], "eq.success")
                self.assertEqual(request.url.params["offset"], "1")
                self.assertEqual(request.url.params["limit"], "10")
            return httpx.Response(200, json=self.audit_rows)
        self.assertEqual(request.url.path, "/rest/v1/profiles")
        rows = [{"id": UID, "role": self.role, "full_name": "Test", "created_at": "2026-01-01T00:00:00Z"}]
        return httpx.Response(200, json=rows if self.profile else [])

    def test_role_matrix(self):
        for role, read, create in [("owner", 200, 201), ("staf", 403, 403), ("admin", 200, 201)]:
            self.role = role
            self.creations = 0
            self.assertEqual(self.client.get("/api/v1/users", headers=self.headers).status_code, read)
            self.assertEqual(self.client.post("/api/v1/users", headers=self.headers, json=BODY).status_code, create)
        self.assertEqual(self.creations, 1)
        self.assertEqual(self.client.post("/api/v1/users", headers=self.headers, json=BODY).status_code, 409)

    def test_identity_and_input(self):
        self.assertEqual(self.client.get("/api/v1/users").status_code, 401)
        self.assertEqual(self.client.get("/api/v1/me", headers={"Authorization": "Bearer expired"}).status_code, 401)
        result = self.client.post("/api/v1/users", json={**BODY, "role": "owner"}, headers=self.headers)
        self.assertEqual(result.status_code, 403)
        self.assertNotIn(BODY["password"], result.text)
        self.profile = False
        self.assertEqual(self.client.post("/api/v1/users", json=BODY, headers=self.headers).status_code, 403)
        self.assertEqual(self.creations, 0)
    def test_public_routes_and_cors(self):
        with patch.dict(os.environ, SUPABASE_SERVICE_ROLE_KEY=""):
            for path in ["/docs", "/openapi.json"]:
                self.assertEqual(self.client.get(path).status_code, 404)
            for path in ["/", "/api/v1/health"]:
                self.assertEqual(self.client.get(path).status_code, 401)
            self.assertEqual(self.client.get("/", headers=self.headers).json()["health"], "/api/v1/health")
            self.assertEqual(self.client.get("/api/v1/me", headers=self.headers).status_code, 200)
            self.assertEqual(self.client.get("/api/v1/users", headers=self.headers).status_code, 200)
            self.assertEqual(self.client.post("/api/v1/users", headers=self.headers, json=BODY).status_code, 503)
            self.assertEqual(self.creations, 0)
        headers = {"Origin": "http://localhost:5173", "Access-Control-Request-Method": "GET",
                   "Access-Control-Request-Headers": "Authorization"}
        preflight = self.client.options("/api/v1/users", headers=headers)
        self.assertEqual(preflight.headers["access-control-allow-origin"], headers["Origin"])
        headers["Origin"] = "http://127.0.0.1:5173"
        headers["Access-Control-Request-Method"] = "POST"
        self.assertEqual(self.client.options("/api/v1/users", headers=headers).headers["access-control-allow-origin"],
                         headers["Origin"])
        headers["Origin"] = "http://localhost:5174"
        self.assertEqual(self.client.options("/api/v1/users", headers=headers).headers["access-control-allow-origin"], headers["Origin"])
        headers["Origin"] = "https://unrelated.invalid"
        self.assertNotIn("access-control-allow-origin", self.client.options("/api/v1/users", headers=headers).headers)

    def test_audit_reads_and_refresh(self):
        self.assertEqual(self.client.get("/api/v1/audit-logs").status_code, 401)
        self.assertEqual(self.client.post("/api/v1/users", headers=self.headers, json=BODY).json()["audit"], "recorded")
        for role in ["admin", "owner"]:
            self.role = role
            for _ in range(2):
                result = self.client.get("/api/v1/audit-logs", headers=self.headers)
                self.assertEqual(result.status_code, 200)
                self.assertEqual(result.json(), self.audit_rows)
                self.assertEqual(len(result.json()), 1)
            self.assertEqual(self.client.get("/api/v1/audit-logs?action=STAFF_ACCOUNT_CREATED&result=success&offset=1&limit=10",
                                             headers=self.headers).status_code, 200)
        self.role = "staf"
        self.assertEqual(self.client.get("/api/v1/audit-logs", headers=self.headers).status_code, 403)

    def test_partial_and_reconciliation(self):
        self.audit_available = False
        created = self.client.post("/api/v1/users", headers=self.headers, json=BODY)
        self.assertEqual(created.status_code, 202)
        self.assertEqual(created.json()["audit"], "pending")
        self.assertEqual(self.audit_rows, [])
        path = f"/api/v1/users/{STAFF_ID}/reconcile-audit"
        self.assertEqual(self.client.post(path, headers=self.headers).status_code, 409)
        self.audit_available = True
        for role in ["owner", "staf"]:
            self.role = role
            self.assertEqual(self.client.post(path, headers=self.headers).status_code, 403)
        self.role = "admin"
        for _ in range(2):
            self.assertEqual(self.client.post(path, headers=self.headers).status_code, 200)
        self.assertEqual(self.creations, 1)
        self.assertEqual(len(self.audit_rows), 1)
