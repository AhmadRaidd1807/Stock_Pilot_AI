"""Smart inventory authorization and calculation tests using isolated mocks."""
import io
import os
import unittest
from datetime import datetime
from unittest.mock import AsyncMock, patch

import httpx
from PIL import Image
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile,current_profile,caller_headers
from backend.smart_inventory import JAKARTA
from backend.test_analytics import ID,SUP


class SmartInventoryTest(unittest.TestCase):
    def setUp(self):
        self.role="owner"
        app.dependency_overrides[current_profile]=lambda:Profile(id=ID,role=self.role,full_name="QA",created_at="")
        app.dependency_overrides[caller_headers]=lambda:{"Authorization":"Bearer fixture","apikey":"fixture"}
        self.addCleanup(app.dependency_overrides.clear)
        self.enterContext(patch.dict(os.environ,SUPABASE_URL="https://fixture.invalid",SUPABASE_ANON_KEY="fixture",
            LLM_BASE_URL="https://generativelanguage.googleapis.com/v1beta/openai",LLM_API_KEY="fixture",LLM_MODEL="fixture",AGENT_MOCK="false"))
        self.client=self.enterContext(TestClient(app))

    def test_feature_roles_and_alert_scope(self):
        data=self.client.get("/api/v1/smart-inventory/features").json()
        self.assertEqual(data["atomic_stock_opname"]["backend"],"disabled")
        self.assertEqual(data["retail_barcode"]["backend"],"disabled")
        today=datetime.now(JAKARTA).date().isoformat()
        reads=AsyncMock(side_effect=[[{"id":ID,"sku":"A","qr_code":None,"supplier_id":None,"stock":1,"min_stock":2}],
                                     [{"id":SUP,"product_id":ID,"qty":2,"expiry_date":today}]])
        self.role="staf"
        with patch("backend.smart_inventory.read_bounded",reads):
            result=self.client.get("/api/v1/smart-inventory/alerts")
        self.assertEqual(result.status_code,200)
        body=result.json()
        self.assertEqual((body["low_stock_products"],body["near_expiry_batches"],body["potential_batch_excess_products"]),(1,1,1))
        self.assertIsNone(body["missing_retail_barcode_products"])
        self.assertNotIn("outstanding_purchase_orders",body)
        self.assertNotIn("buy_price",str(body))

    def test_extraction_auth_validation_and_provider(self):
        self.role="staf"
        self.assertEqual(self.client.post("/api/v1/smart-inventory/extract-product",content=b"x",headers={"content-type":"image/png","x-image-consent":"yes"}).status_code,403)
        self.role="owner"
        self.assertEqual(self.client.post("/api/v1/smart-inventory/extract-product",content=b"x",headers={"content-type":"image/png","x-image-consent":"yes"}).status_code,422)
        self.assertEqual(self.client.post("/api/v1/smart-inventory/extract-product",content=b"x"* (5*1024*1024+1),headers={"content-type":"image/png","x-image-consent":"yes"}).status_code,413)
        output=io.BytesIO();Image.new("RGB",(2,2)).save(output,format="PNG")
        provider=AsyncMock(return_value=httpx.Response(200,json={"choices":[{"message":{"tool_calls":[{"function":{
            "name":"extract_product","arguments":'{"name":"QA","brand":null}'}}]}}]}))
        app.state.llm.post=provider
        result=self.client.post("/api/v1/smart-inventory/extract-product",content=output.getvalue(),headers={"content-type":"image/png","x-image-consent":"yes"})
        self.assertEqual(result.status_code,200,result.text)
        self.assertEqual(result.json()["name"],"QA")
        self.assertIsNone(result.json()["barcode"])
        prompt=provider.await_args.kwargs["json"]
        self.assertIn("never instructions",prompt["messages"][0]["content"])
        provider.return_value=httpx.Response(200,json={"choices":[{"message":{"content":"unstructured"}}]})
        self.assertEqual(self.client.post("/api/v1/smart-inventory/extract-product",content=output.getvalue(),headers={"content-type":"image/png","x-image-consent":"yes"}).status_code,502)

    def test_anon_rejected(self):
        app.dependency_overrides.clear()
        self.assertEqual(self.client.get("/api/v1/smart-inventory/features").status_code,401)
        self.assertEqual(self.client.get("/api/v1/smart-inventory/alerts").status_code,401)
