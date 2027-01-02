"""Real database assertions/concurrency. Explicitly disposable localhost Supabase ONLY.
No migration is applied automatically. Stop cron/workers before running.
"""
import os
from pathlib import Path
from urllib.parse import urlsplit
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import json
from decimal import Decimal


def main():
 dsn=os.getenv('PHASE9_TEST_DSN','')
 if os.getenv('PHASE9_DISPOSABLE_DB')!='YES' or urlsplit(dsn).hostname not in ('localhost','127.0.0.1','::1'):
  raise SystemExit('BLOCKED: requires PHASE9_DISPOSABLE_DB=YES and disposable localhost PHASE9_TEST_DSN.')
 try: import psycopg
 except ImportError: raise SystemExit('BLOCKED: install psycopg[binary] for optional integration tests.')
 actor,category,supplier,po,item=uuid4(),uuid4(),uuid4(),uuid4(),uuid4()
 with psycopg.connect(dsn,autocommit=True) as setup:
  # Never run fixtures against a populated/copied device registry.
  if setup.execute('select exists(select 1 from public.push_subscriptions where is_active)').fetchone()[0]:
   raise SystemExit('BLOCKED: use an isolated DB with no active device subscriptions and stop workers.')
  setup.execute(Path(__file__).with_name('phase9_transactions_disposable.sql').read_text(encoding='utf-8'))
  try:
   with setup.transaction():
    setup.execute("insert into auth.users(id,email,raw_user_meta_data) values(%s,%s,'{}')",(actor,str(actor)+'@example.invalid'))
    setup.execute("update public.profiles set role='owner' where id=%s",(actor,))
    setup.execute("select set_config('request.jwt.claim.sub',%s,true)",(str(actor),))
    setup.execute('insert into public.product_categories(id,name) values(%s,%s)',(category,'Concurrency '+str(category)))
   def connection():
    conn=psycopg.connect(dsn)
    conn.execute("set local statement_timeout='15s'")
    conn.execute("select set_config('request.jwt.claim.sub',%s,true)",(str(actor),))
    return conn
   barrier=Barrier(4)
   def make_product(index):
    with connection() as conn:
     barrier.wait(timeout=10)
     return conn.execute('insert into public.products(sku,name,unit,category) values(null,%s,%s,%s) returning id,sku',
       ('Fixture '+str(index),'pcs','Concurrency '+str(category))).fetchone()
   with ThreadPoolExecutor(max_workers=4) as pool: products=list(pool.map(make_product,range(4)))
   assert len({sku for _,sku in products})==4,'Concurrent SKU collision'
   product=products[0][0]
   with connection() as conn:
    expiry=conn.execute("select (now() at time zone 'Asia/Jakarta')::date+365").fetchone()[0]
    conn.execute('select public.manual_stock_in(%s,%s,10,%s,%s,1.25)',(uuid4(),product,expiry,'Fixture stock'))
   barrier=Barrier(2)
   def checkout(key,qty):
    try:
     with connection() as conn:
      day=conn.execute("select (now() at time zone 'Asia/Jakarta')::date").fetchone()[0]
      barrier.wait(timeout=10)
      result=conn.execute('select public.pos_checkout(%s,%s::jsonb,%s,%s,%s,%s,%s,%s)',
        (key,json.dumps([{'product_id':str(product),'qty':qty}]),str(Decimal(qty)*Decimal('1.25')),'cash','20.00','',day,'Fixture store')).fetchone()[0]
     return ('ok',str(result))
    except psycopg.Error as error: return ('error',error.sqlstate)
   with ThreadPoolExecutor(max_workers=2) as pool:
    first=pool.submit(checkout,uuid4(),8);second=pool.submit(checkout,uuid4(),8);results=[first.result(),second.result()]
   assert sorted(state for state,_ in results)==['error','ok'],'Concurrent oversell not rejected'
   assert any(code=='PT409' for _,code in results),'Expected stock conflict not returned'
   assert setup.execute('select stock from public.products where id=%s',(product,)).fetchone()[0]==2,'Concurrent stock mismatch'
   barrier=Barrier(2);key=uuid4()
   with ThreadPoolExecutor(max_workers=2) as pool:
    first=pool.submit(checkout,key,1);second=pool.submit(checkout,key,1);results=[first.result(),second.result()]
   assert results==[('ok',str(key)),('ok',str(key))],'Concurrent retry was not idempotent'
   assert setup.execute('select stock from public.products where id=%s',(product,)).fetchone()[0]==1,'Replay reduced stock twice'
   target=products[1][0]
   with connection() as conn:
    conn.execute('insert into public.suppliers(id,name) values(%s,%s)',(supplier,'Fixture supplier'))
    conn.execute('update public.products set supplier_id=%s where id=%s',(supplier,target))
    conn.execute("insert into public.purchase_orders(id,supplier_id,status,fulfillment,ordered_at,reason) values(%s,%s,'approved','ordered',now(),'Disposable approved fixture')",(po,supplier))
    conn.execute('insert into public.purchase_order_items(id,po_id,product_id,qty,unit_cost,stock_snapshot) values(%s,%s,%s,5,1,0)',(item,po,target))
   barrier=Barrier(2)
   def receiving(key):
    try:
     with connection() as conn:
      barrier.wait(timeout=10)
      conn.execute('select public.receive_po_batch(%s,%s,%s,4,%s,%s,null)',(po,item,key,expiry,'Concurrent receipt'))
     return 'ok'
    except psycopg.Error as error:return error.sqlstate
   with ThreadPoolExecutor(max_workers=2) as pool:
    first=pool.submit(receiving,uuid4());second=pool.submit(receiving,uuid4());states=[first.result(),second.result()]
   assert sorted(states)==['PT409','ok'],'Concurrent receiving exceeded remaining quantity'
   assert setup.execute('select stock from public.products where id=%s',(target,)).fetchone()[0]==4,'Concurrent receiving stock mismatch'
   assert setup.execute('select count(*) from public.product_batches where product_id=%s',(target,)).fetchone()[0]==1,'Failed receipt left an orphan batch'
   print('PASS: transactional fixture, RLS/permission assertions, concurrent SKU, oversell rejection and same-key replay and concurrent receiving.')
  finally:
   # All targets are fixture-specific IDs on the explicitly disposable local DB.
   with setup.transaction():
    setup.execute("delete from public.notifications where dedupe_key like %s",('phase9:po:'+str(po)+'%',))
    setup.execute('delete from public.po_receipts where item_id=%s',(item,))
    setup.execute('delete from public.purchase_order_items where id=%s',(item,))
    setup.execute('delete from public.purchase_orders where id=%s',(po,))
    setup.execute('delete from public.sale_receipt_lines where sale_id in(select id from public.sales where created_by=%s)',(actor,))
    setup.execute('delete from public.manual_stock_receipts where actor_id=%s',(actor,))
    setup.execute('delete from public.pos_receipts where actor_id=%s',(actor,))
    setup.execute('delete from public.sales where created_by=%s',(actor,))
    setup.execute('delete from public.stock_movements where created_by=%s',(actor,))
    setup.execute('delete from public.product_batches where product_id in(select id from public.products where category_id=%s)',(category,))
    setup.execute('delete from public.products where category_id=%s',(category,))
    setup.execute('delete from public.suppliers where id=%s',(supplier,))
    setup.execute('delete from public.product_categories where id=%s',(category,))
    setup.execute('delete from public.audit_logs where actor_id=%s',(actor,))
    setup.execute('delete from auth.users where id=%s',(actor,))


if __name__=='__main__':main()
