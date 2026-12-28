import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, current_profile, caller_headers

UID = "00000000-0000-4000-a000-000000000002"


class AutomationTest(unittest.TestCase):
    def setUp(self):
        self.role = "admin"
        self.calls, self.llm_calls = [], []
        self.db_error = None
        app.dependency_overrides[current_profile] = lambda: Profile(id=UID, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {"Authorization": "Bearer fixture", "apikey": "public"}
        self.addCleanup(app.dependency_overrides.clear)
        env = patch.dict(os.environ, SUPABASE_URL="https://test.invalid", SUPABASE_ANON_KEY="public-test",
                         LLM_API_KEY="k", LLM_MODEL="m", LLM_BASE_URL="https://llm.invalid/v1", AGENT_MOCK="false")
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        app.state.client = httpx.AsyncClient(base_url="https://db.invalid", transport=httpx.MockTransport(self.upstream))
        app.state.llm = httpx.AsyncClient(transport=httpx.MockTransport(self.llm))

    def upstream(self, req):
        self.calls.append(req)
        self.assertEqual(req.headers["Authorization"], "Bearer fixture")
        if self.db_error:
            return httpx.Response(400, json={"code": self.db_error})
        if req.url.path.endswith("reserve_ai_summary"):
            return httpx.Response(200, json={"summary": None, "body": "Rp1000"})
        return httpx.Response(200, json={"status": "succeeded"})

    def llm(self, req):
        self.llm_calls.append(json.loads(req.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": "Ringkas."}}]})

    def test_run_now_uses_rpc_and_blocks_staff(self):
        self.assertEqual(self.client.post(f"/api/v1/schedules/{UID}/run").status_code, 200)
        self.assertTrue(self.calls[-1].url.path.endswith("/rpc/automation_run_now"))
        self.role, self.calls = "staf", []
        for method, path in (("post", f"/schedules/{UID}/run"), ("get", "/automation/runs"),
                             ("post", f"/automation/runs/{UID}/retry"), ("post", f"/notifications/{UID}/ai-summary")):
            self.assertEqual(getattr(self.client, method)("/api/v1" + path).status_code, 403)
        self.assertEqual(self.calls, [])

    def test_only_owner_changes_settings(self):
        body = {"timezone": "Asia/Jakarta", "monitoring_enabled": True, "expiry_warning_days": 30,
                "max_attempts": 3, "ai_daily_limit": 5}
        self.assertEqual(self.client.patch("/api/v1/automation/settings", json=body).status_code, 403)
        self.assertEqual(self.calls, [])

    def test_ai_quota_stops_before_provider(self):
        self.db_error = "PT429"
        self.assertEqual(self.client.post(f"/api/v1/notifications/{UID}/ai-summary").status_code, 429)
        self.assertEqual(self.llm_calls, [])

    def test_ai_summary_is_saved(self):
        response = self.client.post(f"/api/v1/notifications/{UID}/ai-summary")
        self.assertEqual(response.json(), {"summary": "Ringkas."})
        self.assertTrue(self.calls[-1].url.path.endswith("/rpc/save_ai_summary"))

    def test_missing_migration_is_explained(self):
        self.db_error = "PGRST202"
        response = self.client.get("/api/v1/notifications")
        self.assertEqual(response.status_code, 503)
        self.assertIn("018_automation", response.json()["detail"])
