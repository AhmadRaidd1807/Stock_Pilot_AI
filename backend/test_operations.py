import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient
from backend.main import app
from backend.security import Profile, current_profile, caller_headers

UID = "00000000-0000-4000-a000-000000000002"


class OperationsTest(unittest.TestCase):
    def setUp(self):
        self.role = "admin"
        self.calls = []
        self.status = 200
        self.rows = [{"id": UID}]
        app.dependency_overrides[current_profile] = lambda: Profile(id=UID, role=self.role, full_name="QA", created_at="")
        app.dependency_overrides[caller_headers] = lambda: {"Authorization": "Bearer fixture", "apikey": "public"}
        self.addCleanup(app.dependency_overrides.clear)
        env = patch.dict(os.environ, SUPABASE_URL="https://test.invalid", SUPABASE_ANON_KEY="public-test")
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(app)
        self.addCleanup(self.client.close)
        app.state.client = httpx.AsyncClient(base_url="https://fixture.invalid", transport=httpx.MockTransport(self.upstream))

    def upstream(self, req):
        self.calls.append(req)
        self.assertEqual(req.headers["apikey"], "public")
        self.assertEqual(req.headers["Authorization"], "Bearer fixture")
        return httpx.Response(self.status, json=self.rows)

    def post(self, path, body):
        return self.client.post("/api/v1/"+path, json=body)

    def test_master(self):
        for path, data in [("products", {"sku":"S","name":"S"}), ("suppliers", {"name":"A"}),
                           ("batches", {"product_id":UID,"batch_code":"B","expiry_date":"2027-01-01"})]:
            self.assertEqual(self.post(path,data).status_code,201)
            self.role = "staf"
            self.assertEqual(self.post(path,data).status_code,403)
            self.assertEqual(self.client.patch("/api/v1/"+path+"/"+UID,json={"name":"E"}).status_code,403)
            self.role = "admin"
            self.assertEqual(self.client.delete("/api/v1/"+path+"/"+UID).status_code,405)
        for field,value in [("stock",2),("min_stock",-1),("buy_price",-1)]:
            self.assertEqual(self.post("products",{"name":"test","sku":"s",field:value}).status_code,422)
        self.assertEqual(self.post("suppliers",{"name":"A","moq":0}).status_code,422)
        self.assertEqual(self.post("suppliers",{"name":"A","lead_time_days":-1}).status_code,422)
        self.assertEqual(self.client.patch("/api/v1/batches/"+UID,json={"qty":1}).status_code,422)

    def test_database_rejections(self):
        for code,status in [("23505",409),("23503",422),("23514",422)]:
            self.status=409
            self.rows={"code":code}
            self.assertEqual(self.post("products",{"name":"Test","sku":"T"}).status_code,status)

    def test_transactions(self):
        payload={"product_id":UID,"request_id":UID,"qty":1}
        self.role="staf"
        for kind in ["in","out"]:
            self.assertEqual(self.post("stock-movements",{**payload,"type":kind}).status_code,200)
        self.assertEqual(self.post("stock-movements",{**payload,"type":"adjustment","reason":"Opname"}).status_code,403)
        self.role="owner"
        self.assertEqual(self.post("stock-movements",{**payload,"type":"adjustment"}).status_code,422)
        self.assertEqual(self.post("stock-movements",{**payload,"type":"out","qty":-1}).status_code,422)
        self.assertEqual(self.post("stock-movements",{**payload,"type":"adjustment","qty":-1,"reason":"Opname"}).status_code,200)
        sale={**payload,"unit_price":"2.30","sold_on":"2026-12-24"}
        self.assertEqual(self.post("sales",{**sale,"created_by":UID}).status_code,422)
        self.assertEqual(self.post("sales",{**sale,"unit_price":-1}).status_code,422)
        self.assertEqual(self.post("sales",{**sale,"qty":0}).status_code,422)
        self.calls.clear()
        for _ in range(2):
            self.assertEqual(self.post("sales",sale).status_code,200)
        self.assertEqual(len(self.calls),2)
        self.assertEqual(self.calls[0].content,self.calls[1].content)
        self.assertEqual(self.calls[0].url.path,"/rest/v1/rpc/inventory_transaction")
        self.assertEqual(json.loads(self.calls[0].content)["p_id"],UID)

    def test_reads(self):
        self.role="staf"
        self.client.get("/api/v1/products?limit=2&offset=3")
        self.assertNotIn("buy_price",self.calls[-1].url.params["select"])
        self.assertEqual(self.calls[-1].url.params["limit"],"2")
        self.rows=[]
        self.assertEqual(self.client.get("/api/v1/sales").json(),[])
        self.assertEqual(self.client.get("/api/v1/dashboard/summary").status_code,200)
        self.assertEqual(self.calls[-1].url.path,"/rest/v1/rpc/inventory_summary")
        self.status=503
        self.assertEqual(self.client.get("/api/v1/dashboard/summary").status_code,503)
    def test_dependency_errors(self):
        routes = {"dashboard/summary": "rpc/inventory_summary", "products": "inventory_products",
                  "suppliers": "inventory_suppliers", "batches": "inventory_batches",
                  "stock-movements": "stock_movements", "sales": "sales"}
        for route, dependency in routes.items():
            self.rows = []
            self.status = 200
            self.assertEqual(self.client.get("/api/v1/" + route).status_code, 200)
            self.assertTrue(self.calls[-1].url.path.endswith("/" + dependency))
        for code, upstream, expected in [("PGRST202",404,502),("42P01",404,502),("PGRST200",400,502),
                                          ("42501",403,403),("PGRST003",504,504),("57014",500,504)]:
            self.rows = {"code":code, "message":"private upstream detail"}
            self.status = upstream
            response = self.client.get("/api/v1/dashboard/summary")
            self.assertEqual(response.status_code,expected)
            self.assertIn(code,response.json()["detail"])
            self.assertNotIn("private upstream detail",response.text)
        with patch.dict("os.environ",EXPIRY_WARNING_DAYS="invalid"):
            self.assertEqual(self.client.get("/api/v1/dashboard/summary").status_code,500)

