"""Static draft guardrails only; never a database integration test."""
from pathlib import Path
import unittest

SQL=(Path(__file__).resolve().parent.parent/'supabase/migrations/014_sales_recording_coverage.sql').read_text(encoding='utf8').lower()
class CoverageMigrationStaticTest(unittest.TestCase):
    def test_draft_contains_transaction_snapshot_and_invalidation_guards(self):
        for value in ('begin;','commit;','security invoker',"set search_path=''",'before insert or update or delete on public.sales',
                      'after insert or update or delete on public.sales','pg_try_advisory_xact_lock(214022491,14001)',
                      "status='confirmed' then 'invalidated'",'p_expected_sales_revision','sales_coverage_snapshot',
                      'before truncate on public.sales','auth.uid()','public.is_manager()',
                      'sales_coverage_reconciliation','p_expected_count','p_expected_quantity',
                      "errcode='55p03'",'reconciled_count','reconciled_quantity'):
            self.assertIn(value,SQL)
        self.assertNotIn('grant select on public.sales to authenticated',SQL)
        self.assertNotIn('drop table',SQL)
if __name__=='__main__': unittest.main()
