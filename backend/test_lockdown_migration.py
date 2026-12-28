"""Static migration safety invariants. These do not test PostgreSQL execution."""
from pathlib import Path
import re
import unittest

SQL = (Path(__file__).resolve().parent.parent / 'supabase/migrations/012_financial_privilege_lockdown.sql').read_text(encoding='utf8').lower()


class LockdownMigrationStaticTest(unittest.TestCase):
    def test_transaction_and_sensitive_revocations(self):
        self.assertRegex(SQL, r'\bbegin\s*;')
        self.assertRegex(SQL, r'\bcommit\s*;')
        for statement in (
            'revoke select (buy_price) on public.products',
            'revoke select (unit_price) on public.sales',
            'revoke select (buy_price) on public.inventory_products'):
            self.assertIn(statement, SQL)
        self.assertIn('from public,anon,authenticated', SQL)
        self.assertIn("has_column_privilege(role_name", SQL)
        self.assertIn("has_table_privilege(role_name", SQL)


    def test_anonymous_operational_grants_are_removed_and_asserted(self):
        self.assertIn("anonymous operational select remains", SQL)
        self.assertIn("has_column_privilege('anon','public.'||rel.relation_name,col,'select')", SQL)
        self.assertRegex(SQL, r'revoke select \(id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at\)\s+on public\.products from public,anon,authenticated')
        self.assertRegex(SQL, r'revoke select \(id,product_id,qty,sold_on,created_by,created_at,batch_id\)\s+on public\.sales from public,anon,authenticated')
        self.assertRegex(SQL, r'revoke select \(id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status\)\s+on public\.inventory_products from public,anon,authenticated')

    def test_select_grants_never_include_financial_columns(self):
        grants=re.findall(r'grant\s+select\s*\(([^)]*)\)\s+on\s+public\.(\w+)\s+to\s+authenticated',SQL,re.S)
        self.assertEqual({relation for _,relation in grants},{'products','sales','inventory_products'})
        for columns,_ in grants:
            self.assertNotIn('buy_price',columns)
            self.assertNotIn('unit_price',columns)
        self.assertNotRegex(SQL,r'grant\s+select\s+on\s+public\.(products|sales|inventory_products)')

    def test_profile_and_stock_guards_and_no_business_data_mutation(self):
        self.assertIn("has_any_column_privilege('authenticated','public.profiles','update')",SQL)
        self.assertIn("array['id','stock','created_at']",SQL)
        self.assertIn("public.decide_po(uuid,boolean,text,numeric)",SQL)
        self.assertNotRegex(SQL,r'(?m)^\s*(insert\s+into|update\s+public\.|delete\s+from|truncate\s+)')
        self.assertNotRegex(SQL,r'(?m)^\s*(drop\s+table|drop\s+view|drop\s+trigger)')


if __name__=='__main__': unittest.main()
