"""Local disposable DB only. Commits an edit to the supplied manual draft fixture."""
import argparse
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from decimal import Decimal
from uuid import UUID, uuid4


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--actor', type=UUID, required=True, help='Owner fixture UUID')
    parser.add_argument('--po', type=UUID, required=True, help='manual draft fixture UUID')
    parser.add_argument('--port', type=int, default=54322)
    args = parser.parse_args()
    cmd = ['psql', '-X', '-w', '-qAt', '-v', 'ON_ERROR_STOP=1', '-v', 'VERBOSITY=verbose',
           '-h', '127.0.0.1', '-p', str(args.port), '-U', 'postgres', '-d', 'postgres']
    env = {k: v for k, v in os.environ.items() if k not in ('PGHOSTADDR', 'PGSERVICE', 'PGOPTIONS')}
    def query(sql):
        return subprocess.check_output(cmd + ['-c', sql], env=env, text=True, timeout=10).strip()
    snapshot = query(f"""select revision || '|' || coalesce((select sum(qty*unit_cost)
       from public.purchase_order_items where po_id=o.id),0) from public.purchase_orders o
       where id='{args.po}' and status='draft' and not created_by_ai""")
    if not snapshot:
        raise RuntimeError('A manual draft fixture is required')
    revision, total = snapshot.split('|')
    revision, total = int(revision), Decimal(total)
    run_id = 'phase3_' + uuid4().hex
    first = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                             env=env, text=True, bufsize=1)
    try:
        first.stdin.write(f"begin; select id from public.purchase_orders where id='{args.po}' for update;\n")
        first.stdin.flush()
        if first.stdout.readline().strip() != str(args.po):
            raise RuntimeError('PO fixture unavailable')
        decision = (f"begin; set local role authenticated; set local request.jwt.claim.sub='{args.actor}'; "
                    f"select public.decide_po_reviewed('{args.po}',true,'',{total},{revision}); commit;")
        with ThreadPoolExecutor(max_workers=1) as pool:
            contender = pool.submit(subprocess.run, cmd + ['-c', decision],
                                    env={**env, 'PGAPPNAME': run_id}, text=True, capture_output=True, timeout=20)
            for _ in range(40):
                if query(f"select count(*) from pg_stat_activity where application_name='{run_id}' and wait_event_type='Lock'") == '1':
                    break
                time.sleep(.1)
            else:
                raise RuntimeError('Decision did not wait on the draft lock')
            first.stdin.write(f"""set local role authenticated; set local request.jwt.claim.sub='{args.actor}';
select public.save_manual_po(o.id,o.revision,o.supplier_id,o.reason,coalesce(o.notes,''),
  (select jsonb_agg(jsonb_build_object('product_id',i.product_id,'qty',i.qty,'unit_cost',i.unit_cost))
   from public.purchase_order_items i where i.po_id=o.id))
from public.purchase_orders o where o.id='{args.po}';
commit;
\\q
""")
            first.stdin.flush()
            if first.wait(timeout=10) != 0:
                raise RuntimeError('Edit failed')
            result = contender.result()
            if result.returncode == 0 or 'PT409' not in result.stderr:
                raise RuntimeError('Expected stale decision to fail with PT409')
        actual = query(f"select status::text || '|' || revision from public.purchase_orders where id='{args.po}'")
        if actual != f'draft|{revision + 1}':
            raise RuntimeError('Unexpected status or revision after concurrent edit')
        print('PASS: edit committed and stale approval rejected')
    finally:
        if first.poll() is None:
            first.kill()
            first.wait()


if __name__ == '__main__':
    main()
