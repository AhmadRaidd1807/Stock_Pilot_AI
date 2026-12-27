"""Static SQL invariants only; does not execute migration 013."""
from pathlib import Path
import re
import unittest

SQL = (Path(__file__).resolve().parent.parent / 'supabase/migrations/013_inventory_view_compatibility.sql').read_text().lower()

class InventoryViewMigrationTest(unittest.TestCase):
    def test_view_projection_and_acl_guards(self):
        view = SQL.split('create view public.inventory_products_operational', 1)[1].split(';', 1)[0]
        self.assertIn('security_invoker=true', view)
        self.assertNotIn('buy_price', view)
        self.assertNotRegex(view, r'select\s+\*|p\.\*')
        self.assertIn('stock_status', view)
        self.assertIn("has_column_privilege('anon','public.inventory_products_operational',col,'select')", SQL)
        self.assertIn("'public.products','buy_price','select'", SQL)
        self.assertIn("'public.sales','unit_price','select'", SQL)
        self.assertIn("'public.inventory_products','buy_price','select'", SQL)
        self.assertRegex(SQL, r'\bbegin\s*;')
        self.assertRegex(SQL, r'\bcommit\s*;')
        self.assertNotRegex(SQL, r'grant\s+select\s+on\s+public\.products')
        self.assertNotRegex(SQL, r'\bdrop\s+(?:view|table)\b')

if __name__ == '__main__': unittest.main()
