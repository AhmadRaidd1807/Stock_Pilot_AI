"""Two psql sessions against a disposable loopback Supabase database.

Use an approved, ordered, untouched fixture item. This test commits its receipt.
Pass --help for parameters. The connection uses the local postgres login/pgpass.
"""
import argparse
import os
import subprocess
import time
from concurrent.futures import ThreadPoolExecutor
from uuid import UUID, uuid4


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("actor", "po", "item"):
        parser.add_argument("--"+name, required=True, type=UUID)
    parser.add_argument("--batch", type=UUID)
    parser.add_argument("--port", type=int, default=54322)
    args = parser.parse_args()
    cmd = ["psql", "-X", "-w", "-qAt", "-v", "ON_ERROR_STOP=1", "-v", "VERBOSITY=verbose",
           "-h", "127.0.0.1", "-p", str(args.port), "-U", "postgres", "-d", "postgres"]
    env = {k:v for k,v in os.environ.items() if k not in ("PGHOSTADDR","PGSERVICE","PGOPTIONS")}
    def query(sql):
        return subprocess.check_output(cmd+["-c",sql],env=env,text=True,timeout=10).strip()
    qty = int(query(f"""select remaining from public.po_outstanding
        where id='{args.item}' and remaining>0 and exists(select 1 from public.purchase_order_items
        where id='{args.item}' and po_id='{args.po}' and qty=remaining)"""))
    batch = f"'{args.batch}'" if args.batch else "null"
    prefix = f"begin; set local role authenticated; set local request.jwt.claim.sub='{args.actor}';"
    def receive(key):
        return f"select public.receive_po_item('{args.po}','{args.item}','{key}',{qty},{batch},'QA concurrency');"
    run_id = uuid4().hex
    first = subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.PIPE,
                             env=env,text=True,bufsize=1)
    try:
        # A holds the row lock before either receipt is attempted.
        first.stdin.write(f"begin; set local lock_timeout='5s'; select id from public.purchase_orders where id='{args.po}' for update;\n")
        first.stdin.flush()
        if first.stdout.readline().strip()!=str(args.po):
            raise RuntimeError("Fixture PO unavailable")
        with ThreadPoolExecutor(max_workers=1) as pool:
            contender = pool.submit(subprocess.run,cmd+["-c",prefix+receive(uuid4())+"commit;"],
                                    env={**env,"PGAPPNAME":run_id},text=True,capture_output=True,timeout=20)
            for _ in range(40):
                if query(f"select count(*) from pg_stat_activity where application_name='{run_id}' and wait_event_type='Lock'")=="1":
                    break
                time.sleep(0.1)
            else:
                first.stdin.write("rollback;\n"); first.stdin.flush()
                raise RuntimeError("Second session did not reach the lock")
            first.stdin.write(prefix.removeprefix("begin;")+receive(uuid4())+"commit;\n\\q\n")
            first.stdin.flush()
            if first.wait(timeout=10)!=0:
                raise RuntimeError("First receipt failed")
            other = contender.result()
            if other.returncode==0 or "PT409" not in other.stderr:
                raise RuntimeError("Expected second receipt to return PT409")
        count = query(f"select count(*) from public.po_receipts where item_id='{args.item}'")
        if count!="1":
            raise RuntimeError("Expected exactly one receipt")
        print("PASS: concurrent receipt serialized, duplicate quantity rejected")
    finally:
        if first.poll() is None:
            first.kill()
            first.wait()


if __name__ == "__main__":
    main()
