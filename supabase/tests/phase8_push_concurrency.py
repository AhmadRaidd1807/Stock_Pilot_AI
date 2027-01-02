"""Optional real PostgreSQL locking test. Requires an explicitly disposable LOCAL Supabase DB.
Run: set PHASE8_DISPOSABLE_DB=YES, set PHASE8_TEST_DSN, then execute this file.
Requires psycopg[binary]. No HTTP provider calls are performed.
"""
import os
from urllib.parse import urlsplit
from uuid import uuid4


def main():
    dsn=os.getenv('PHASE8_TEST_DSN','')
    if os.getenv('PHASE8_DISPOSABLE_DB')!='YES' or urlsplit(dsn).hostname not in ('localhost','127.0.0.1','::1'):
        raise SystemExit('Require PHASE8_DISPOSABLE_DB=YES and a disposable localhost PHASE8_TEST_DSN.')
    import psycopg
    uid=uuid4()
    with psycopg.connect(dsn,autocommit=True) as setup:
        if setup.execute("select exists(select 1 from public.push_deliveries where status in ('pending','retry','processing'))").fetchone()[0]:
            raise SystemExit('Stop workers and use a database with an empty push queue.')
        try:
            with setup.transaction():
                setup.execute("insert into auth.users(id,email,raw_user_meta_data) values(%s,%s,'{}')",(uid,str(uid)+'@example.invalid'))
                setup.execute('insert into public.notification_preferences(user_id,push_enabled) values(%s,true)',(uid,))
                for i in range(2):
                    sid=setup.execute("insert into public.push_subscriptions(user_id,endpoint,p256dh,auth) values(%s,%s,%s,%s) returning id",
                        (uid,'https://fcm.googleapis.com/test/'+str(uid)+'/'+str(i),'A'*87,'A'*22)).fetchone()[0]
                    setup.execute('insert into public.push_deliveries(subscription_id,user_id) values(%s,%s)',(sid,uid))
            with psycopg.connect(dsn) as first,psycopg.connect(dsn) as second:
                second.execute("set local statement_timeout='2s'")
                one=first.execute('select public.push_claim(1,5)').fetchone()[0][0]
                two=second.execute('select public.push_claim(1,5)').fetchone()[0][0]
                assert one['id']!=two['id'],'Concurrent workers claimed the same delivery'
                # First transaction still holds its lock: second must have skipped it.
                assert first.execute('select public.push_finish(%s,%s,%s,%s,%s,%s)',
                    (one['id'],str(uuid4()),'sent','',1,False)).fetchone()[0] is False
            print('PASS: two concurrent transactions claim distinct jobs; stale lease completion rejected.')
        finally:
            setup.execute('delete from auth.users where id=%s',(uid,))


if __name__=='__main__': main()
