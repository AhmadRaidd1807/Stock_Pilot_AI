"""Shared, fail-closed join for manager financial RPC results."""
from decimal import Decimal
from uuid import UUID


class FinancialJoinError(ValueError):
    pass


def product_ids(rows):
    if len(rows) > 100:
        raise FinancialJoinError("Halaman data melebihi batas finansial.")
    try:
        ids = [str(UUID(str(row["id"]))) for row in rows]
    except (KeyError, TypeError, ValueError, AttributeError):
        raise FinancialJoinError("Identitas data operasional tidak valid.") from None
    if len(set(ids)) != len(ids):
        raise FinancialJoinError("Identitas data operasional duplikat.")
    return ids


def join_financial_rows(rows, financials, kind):
    if kind not in ("products", "sales"):
        raise FinancialJoinError("Jenis data finansial tidak valid.")
    ids = product_ids(rows)
    if not isinstance(financials, list):
        raise FinancialJoinError("Respons data finansial tidak valid.")
    id_field, price_field = (("product_id", "buy_price") if kind == "products" else ("sale_id", "unit_price"))
    prices = {}
    try:
        for item in financials:
            key = str(UUID(str(item[id_field])))
            price = item[price_field]
            value = Decimal(str(price))
            if key in prices or key not in ids or price is None or not value.is_finite() or value < 0:
                raise ValueError("invalid financial record")
            prices[key] = price
    except (KeyError, TypeError, ValueError, ArithmeticError, AttributeError):
        raise FinancialJoinError("Respons data finansial tidak valid.") from None
    if set(prices) != set(ids):
        raise FinancialJoinError("Data finansial belum lengkap. Muat ulang halaman.")
    return [{**row, price_field: prices[row_id]} for row, row_id in zip(rows, ids)]
