"""Interactive read-only Phase 4 API acceptance; never saves or prints tokens.
Auth login creates sessions. No business writes or coverage mutations occur.
Run with existing approved QA data and a local FastAPI server.
"""
import getpass
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from phase_4a0_acceptance_runner import Runner, config, safe_public_key, safe_supabase_url, safe_api_url, uuid_valid


def main():
    settings=config()
    back=settings.get('SUPABASE_URL','').rstrip('/'); front=settings.get('VITE_SUPABASE_URL','').rstrip('/')
    if back and front and back.lower()!=front.lower(): raise SystemExit('BLOCKED: URL project backend/frontend berbeda')
    base=(back or front or input('Supabase HTTPS URL: ').strip()).rstrip('/')
    key=settings.get('SUPABASE_ANON_KEY') or settings.get('VITE_SUPABASE_ANON_KEY') or getpass.getpass('Public API key: ').strip()
    api=(settings.get('VITE_API_URL') or 'http://127.0.0.1:8000/api/v1').rstrip('/')
    if not safe_supabase_url(base) or not safe_public_key(key) or not safe_api_url(api):
        raise SystemExit('BLOCKED: diperlukan Supabase HTTPS, public key dan FastAPI localhost')
    print('Target:',urlparse(base).hostname,'| kredensial dimasukkan lokal dan tidak disimpan.')
    r=Runner(base,key,api)
    for role in ('owner','admin','staf'): r.sign_in(role)
    today=datetime.now(timezone(timedelta(hours=7))).date()
    end=today-timedelta(days=1)
    start=end-timedelta(days=6)
    dates=f'start={start}&end={end}'
    counters={'PASS':0,'FAIL':0,'BLOCKED':0}
    def check(label,role,response,predicate):
        status,body=response
        detail=body.get('detail') if isinstance(body,dict) else None
        capacity=status==422 and isinstance(detail,str) and any(
            marker in detail.lower() for marker in ('melebihi','terlalu banyak'))
        if status in (0,500,502,503,504) or (status==401 and role!='anon') or capacity:
            outcome='BLOCKED'
        else:
            try: outcome='PASS' if predicate(status,body) else 'FAIL'
            except (TypeError,KeyError,ValueError,AttributeError): outcome='FAIL'
        counters[outcome]+=1
        print(f'{outcome} | {role} | {label} | HTTP {status}')
    owner=r.tokens.get('owner'); product=None
    if owner:
        requested=input('UUID produk QA (Enter untuk SKU QA-013-ADM): ').strip()
        if not requested or uuid_valid(requested):
            params={'select':'id','limit':'2',('id' if requested else 'sku'):'eq.'+(requested or 'QA-013-ADM')}
            status,rows=r.request(owner,'/rest/v1/products',params)
            if status==200 and isinstance(rows,list) and len(rows)==1 and uuid_valid(rows[0].get('id')): product=rows[0]['id']
    print('Fixture produk:', 'tersedia' if product else 'BLOCKED')
    for role in ('owner','admin','staf'):
        token=r.tokens.get(role)
        for label,path in (('daftar','/analytics/products?days=30&limit=5'),('expiry','/analytics/expiry?days=30&limit=5'),
                           ('revenue','/analytics/revenue?days=7'),('procurement','/analytics/procurement?days=7'),
                           ('rekomendasi','/analytics/recommendations?days=30&limit=5'),
                           ('dashboard','/analytics/dashboard?days=14'),
                           ('produk khusus','/analytics/products?limit=5&'+dates),
                           ('revenue khusus','/analytics/revenue?'+dates),
                           ('pengadaan khusus','/analytics/procurement?'+dates),
                           ('proyeksi operasional','/analytics/report-data/products?limit=5&financial=false'),
                           ('rentang tidak valid','/analytics/products?start='+str(today)+'&end='+str(today))):
            if not token:
                counters['BLOCKED']+=1; print(f'BLOCKED | {role} | {label} | role tidak valid'); continue
            is_manager=role in ('owner','admin')
            def valid(status,body):
                if label=='rentang tidak valid': return status==422
                if label in ('revenue','procurement','rekomendasi','revenue khusus','pengadaan khusus') and not is_manager: return status==403
                if status!=200 or not isinstance(body,dict): return False
                if label=='dashboard':
                    if not all(isinstance(body.get(k),int) for k in ('sku','low','empty','expired','expiring','units')): return False
                    if is_manager: return 'procurement_attention' in body
                    return 'procurement_attention' not in body and body.get('value') is None and body.get('revenue') is None
                if label=='revenue khusus': return (body.get('start'),body.get('end'))==(str(start),str(end))
                if label=='pengadaan khusus':
                    return (body.get('created_from'),body.get('created_through'))==(str(start),str(end)) and isinstance(body.get('suppliers'),list) and all(
                        all(key in row['observed_lead_time'] for key in ('first','complete','partially_received_orders','incomplete_timestamps'))
                        for row in body['suppliers'])
                if label=='proyeksi operasional':
                    return isinstance(body.get('items'),list) and all('buy_price' not in item for item in body['items'])
                if label in ('daftar','expiry','produk khusus'):
                    items=body.get('items')
                    if not isinstance(items,list): return False
                    for item in items:
                        if not isinstance(item,dict) or 'expiry' not in item: return False
                        quality=item.get('quality_details',{})
                        if quality.get('coverage_snapshot')!='unavailable' or quality.get('forecast_eligible') is not False: return False
                        if item.get('forecast',{}).get('baseline_comparison') != []: return False
                        if label=='produk khusus' and (item.get('period_start'),item.get('period_end'))!=(str(start),str(end)): return False
                        if not is_manager and ('procurement' in item or 'current_cost_value_at_risk' in item['expiry']): return False
                    return True
                return True
            check(label,role,r.request(token,path,api=True),valid)
        if not token or not product:
            counters['BLOCKED']+=1; print(f'BLOCKED | {role} | detail | akun atau fixture tidak tersedia')
        else:
            def detail_ok(status,body):
                if status!=200 or not isinstance(body,dict) or body.get('product_id')!=product: return False
                if body.get('quality_details',{}).get('coverage_snapshot')!='unavailable': return False
                if body.get('forecast',{}).get('daily') is not None: return False
                if body.get('forecast',{}).get('baseline_comparison') != []: return False
                return role!='staf' or ('procurement' not in body and 'current_cost_value_at_risk' not in body.get('expiry',{}))
            check('detail',role,r.request(token,'/analytics/products/'+product,api=True),detail_ok)
    for endpoint in ('products','revenue','procurement','recommendations','expiry','dashboard','report-data/products'):
        check('tanpa sesi '+endpoint,'anon',r.request(None,'/analytics/'+endpoint,api=True),lambda status,body:status==401)
    print('Jumlah:',sum(counters.values()),'PASS:',counters['PASS'],'FAIL:',counters['FAIL'],'BLOCKED:',counters['BLOCKED'])
    print('Hasil tidak membuktikan concurrency, rollback, atau seluruh jalur kebocoran.')
    return 1 if counters['FAIL'] else 2 if counters['BLOCKED'] else 0


if __name__=='__main__':
    try: raise SystemExit(main())
    except (KeyboardInterrupt,EOFError): raise SystemExit('BLOCKED: dihentikan sebelum selesai')
