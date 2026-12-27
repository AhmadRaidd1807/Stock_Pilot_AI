"""ISOLATED LOCAL POSTGRES ONLY: limited lock and reconciliation smoke checks.

This is NOT the full concurrency/rollback suite. Never use shared Supabase.
Requires psycopg 3 installed separately and an already migrated disposable local
DB. Environment: COVERAGE_TEST_DSN, COVERAGE_TEST_MANAGER_UUID,
COVERAGE_TEST_DAY (completed ISO date), COVERAGE_TEST_ISOLATED=YES_LOCAL_ONLY.
The DB name must begin stockpilot_test_; host must be localhost or loopback.
This cannot prove isolation or safe deployment; it performs rollback-only writes.
"""
import json
import os
from datetime import date
from uuid import UUID


def main():
    if os.environ.get('COVERAGE_TEST_ISOLATED') != 'YES_LOCAL_ONLY':
        raise SystemExit('BLOCKED: explicit isolated environment acknowledgement required')
    try:
        import psycopg
        from psycopg.conninfo import conninfo_to_dict
    except ImportError:
        raise SystemExit('BLOCKED: psycopg 3 is not installed; no dependency was installed')
    try:
        config=conninfo_to_dict(os.environ['COVERAGE_TEST_DSN'])
        manager=str(UUID(os.environ['COVERAGE_TEST_MANAGER_UUID']))
        day=date.fromisoformat(os.environ['COVERAGE_TEST_DAY'])
    except (KeyError, ValueError):
        raise SystemExit('BLOCKED: missing or invalid isolated test configuration')
    allowed={'host','port','dbname','user','password','sslmode','connect_timeout'}
    if (set(config)-allowed or config.get('host') not in ('localhost','127.0.0.1','::1')
        or not config.get('dbname','').startswith('stockpilot_test_')):
        raise SystemExit('BLOCKED: local host and stockpilot_test_ database required')
    # Ignore libpq environment overrides, which could redirect a local DSN.
    for name in list(os.environ):
        if name.upper().startswith('PG'):
            os.environ.pop(name, None)
    # Test harness must provision fixtures and migrations in isolation beforehand.
    try:
        with psycopg.connect(**config) as first, psycopg.connect(**config) as second:
            first.autocommit=False; second.autocommit=False
            with first.cursor() as a, second.cursor() as b:
                a.execute('SELECT current_database()'); actual=a.fetchone()[0]
                if actual != config['dbname']: raise RuntimeError('database mismatch')
                a.execute('SELECT pg_try_advisory_xact_lock(%s,%s)',(214022491,14001))
                if a.fetchone()[0] is not True: raise RuntimeError('initial test lock busy')
                b.execute('SELECT pg_try_advisory_xact_lock(%s,%s)',(214022491,14001))
                if b.fetchone()[0] is not False: raise RuntimeError('contending lock unexpectedly acquired')
                first.rollback()
                b.execute('SELECT pg_try_advisory_xact_lock(%s,%s)',(214022491,14001))
                if b.fetchone()[0] is not True: raise RuntimeError('released lock not obtainable')
                second.rollback()
                a.execute("SELECT set_config('request.jwt.claim.sub', %s, true)",(manager,))
                a.execute("SELECT set_config('request.jwt.claims', %s, true)",
                          (json.dumps({'sub':manager,'role':'authenticated'}),))
                a.execute('SET LOCAL ROLE authenticated')
                a.execute('SELECT public.sales_coverage_reconciliation(%s)',(day,))
                review=a.fetchone()[0]
                if not isinstance(review,dict) or review.get('business_date')!=day.isoformat():
                    raise RuntimeError('invalid reconciliation contract')
                # Impossible expected revision must not change state; entire transaction rolls back.
                try:
                    a.execute('SELECT public.sales_coverage_change(%s,%s,%s,%s,%s,%s,%s,%s)',
                        (day,'confirm',review['revision']+999999,review['sales_revision'],review['recorded_count'],review['recorded_quantity'],True,'isolated smoke test'))
                except psycopg.Error as exc:
                    if exc.sqlstate != '40001': raise RuntimeError('unexpected stale revision result') from None
                else:
                    raise RuntimeError('stale revision accepted')
                first.rollback()
        print('PASS: isolated nonblocking advisory lock and stale revision smoke checks.')
        print('BLOCKED: no real concurrent sales, invalidation, deadlock or rollback integration verified by this smoke test.')
    except (psycopg.Error,RuntimeError):
        raise SystemExit('FAIL/BLOCKED: isolated smoke test failed; inspect safely without sharing DSN or credentials') from None


if __name__=='__main__': main()
