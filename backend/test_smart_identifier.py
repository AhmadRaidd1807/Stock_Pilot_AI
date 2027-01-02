import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from fastapi import HTTPException
from backend.operations import lookup_identifier, fefo_candidate
from uuid import UUID
from datetime import datetime, timedelta
from backend.operations import Day

class IdentifierTests(unittest.IsolatedAsyncioTestCase):
    async def test_exact_leading_zero_and_no_financial_field(self):
        row={"id":"00000000-0000-4000-8000-000000000001","sku":"00123","name":"A","buy_price":"secret"}
        with patch("backend.operations.rest",AsyncMock(side_effect=[[{"products":row}],[]])) as rest:
            found=await lookup_identifier(None,SimpleNamespace(role="staf",id=row["id"]),{},"00123")
        self.assertNotIn("buy_price",found)
        self.assertEqual(rest.await_args_list[0].kwargs["params"]["products.sku"],"eq.00123")
        for call in rest.await_args_list:
            self.assertEqual(call.args[3], "stock_assignments")
            self.assertEqual(call.kwargs["params"]["staff_id"], "eq." + row["id"])

    async def test_collision_missing_and_invalid(self):
        for responses,status in [([[{"id":"00000000-0000-4000-8000-000000000001"}],[{"id":"00000000-0000-4000-8000-000000000002"}]],409),([[],[]],404)]:
            with patch("backend.operations.rest",AsyncMock(side_effect=responses)):
                with self.assertRaises(HTTPException) as error:
                    await lookup_identifier(None,SimpleNamespace(role="owner"),{},"abc")
                self.assertEqual(error.exception.status_code,status)
        with self.assertRaises(HTTPException):
            await lookup_identifier(None,SimpleNamespace(role="staf"),{},"bad\nvalue")


    async def test_invalid_identity_is_not_accepted(self):
        with patch("backend.operations.rest",AsyncMock(return_value=[{"id":"invalid"}])):
            with self.assertRaises(HTTPException) as error:
                await lookup_identifier(None,SimpleNamespace(role="owner"),{},"code")
            self.assertEqual(error.exception.status_code,502)


    async def test_fefo_uses_filtered_bounded_query(self):
        product=UUID("00000000-0000-4000-8000-000000000001")
        today=datetime.now(Day).date()
        row={"id":"00000000-0000-4000-8000-000000000002","product_id":str(product),
             "batch_code":"B","expiry_date":str(today),"qty":1}
        with patch("backend.operations.rest",AsyncMock(return_value=[row])) as rest:
            self.assertEqual((await fefo_candidate(None,SimpleNamespace(role="staf"),{},product))["batch"]["id"],row["id"])
            params=rest.await_args.kwargs["params"]
            self.assertEqual((params["qty"],params["order"],params["limit"]),("gt.0","expiry_date.asc,id.asc",1))
        row["expiry_date"]=str(today-timedelta(days=1))
        with patch("backend.operations.rest",AsyncMock(return_value=[row])):
            with self.assertRaises(HTTPException) as error:
                await fefo_candidate(None,SimpleNamespace(role="staf"),{},product)
            self.assertEqual(error.exception.status_code,502)
