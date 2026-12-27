"""Interactive read-only security acceptance. No credentials or results are saved.

Use dedicated test accounts and approved existing fixtures. All database calls
are GET or the three known STABLE read-only RPCs. Login creates Auth sessions;
no business data, grants, policies, or user roles are changed.
"""
import base64
import getpass
import json
import os
from pathlib import Path
import re
import sys
from urllib.parse import urlparse
from uuid import UUID

from phase_4a0_lockdown_roles_readonly import call, denied

ROOT = Path(__file__).resolve().parents[2]
READ_RPCS = {'manager_product_financials', 'manager_sales_financials', 'inventory_summary'}
RESTRICTED = ('purchase_orders', 'purchase_order_items', 'po_receipts', 'agent_runs', 'audit_logs')


def config():
    # Only public configuration keys are read; service-role keys are ignored.
    keys = {'SUPABASE_URL', 'VITE_SUPABASE_URL', 'SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'VITE_API_URL'}
    values = {}
    for path in (ROOT / '.env', ROOT / '.env.local', ROOT / 'backend/.env', ROOT / 'backend/.env.local'):
        if not path.is_file():
            continue
        for line in path.read_text(encoding='utf-8-sig').splitlines():
            if '=' not in line or line.lstrip().startswith('#'):
                continue
            name, value = line.split('=', 1)
            name = name.strip()
            if name in keys:
                values[name] = value.strip().strip('"').strip("'")
    values.update({key: os.environ[key] for key in keys if os.environ.get(key)})
    return values


def safe_public_key(key):
    if key.startswith('sb_publishable_'):
        return True
    try:
        part = key.split('.')[1]
        claims = json.loads(base64.urlsafe_b64decode(part + '=' * (-len(part) % 4)))
        return len(key.split('.')) == 3 and claims.get('role') == 'anon' and not claims.get('sub')
    except (IndexError, ValueError, TypeError, AttributeError):
        return False


def safe_supabase_url(url):
    parsed = urlparse(url)
    return (parsed.scheme == 'https' and parsed.hostname is not None and
            parsed.hostname.lower().endswith('.supabase.co') and not parsed.username and
            not parsed.password and not parsed.query and not parsed.fragment and not parsed.path.strip('/'))


def safe_api_url(url):
    parsed = urlparse(url)
    return (parsed.hostname in ('localhost', '127.0.0.1', '::1') and parsed.scheme in ('http', 'https')
            and not parsed.username and not parsed.password and not parsed.query and not parsed.fragment)


def uuid_valid(value):
    try:
        UUID(value)
        return True
    except (ValueError, TypeError, AttributeError):
        return False


def response_code(body):
    code = (body.get('code') or body.get('error_code')) if isinstance(body, dict) else None
    return code if isinstance(code, str) and (re.fullmatch(r'(?:PGRST[0-9]{3}|[A-Z0-9]{5})', code) or code in ('invalid_api_key','UNAUTHORIZED_INVALID_API_KEY','bad_jwt')) else '-'



def fixture_id(table, value):
    if table == 'audit_logs':
        if isinstance(value, bool):
            return None
        if isinstance(value, int):
            number = value
        elif isinstance(value, str) and re.fullmatch(r'-?[0-9]+', value):
            number = int(value)
        else:
            return None
        return str(number) if -9223372036854775808 <= number <= 9223372036854775807 else None
    return str(UUID(value)) if isinstance(value, str) and uuid_valid(value) else None


def planned_checks():
    # Stable identities: every check exists even if credentials/fixtures are missing.
    plan = {(r, 'Auth dan validasi identitas') for r in ('owner','admin','staf')}
    plan |= {('owner','Fixture produk'), ('owner','Fixture produk batch')}
    plan |= {('owner','Fixture '+t) for t in ('sales','product_batches','stock_movements') + RESTRICTED}
    plan.add(('anon','Anonymous context'))
    operational = ('products','inventory_products_operational','sales','product_batches','stock_movements')
    for role in ('owner','admin','staf'):
        plan |= {(role,'Operasional '+t) for t in operational}
        plan |= {(role,'Produk '+x) for x in ('filter','sort')}
    plan |= {('anon','Anonymous operasional '+t) for t in operational}
    for role in ('owner','admin','staf','anon'):
        for table in ('products','sales','inventory_products'):
            plan |= {(role,table+' '+action) for action in ('select','filter','sort','wildcard')}
        plan |= {(role,x) for x in ('Nested sales.products.buy_price','manager_product_financials',
                                   'manager_sales_financials','Dashboard inventory_summary')}
        plan |= {(role,'Resource '+t) for t in RESTRICTED}
    for role in ('owner','admin','staf'):
        plan |= {(role,'FastAPI '+x) for x in ('products','sales','users','audit-logs','agent/runs','purchase-orders')}
    plan |= {('anon','FastAPI unauth '+x) for x in ('products','users','agent/runs')}
    return plan


def jwt_is_anon(token):
    try:
        parts = token.split('.')
        if len(parts) != 3 or not all(parts): return False
        payload = json.loads(base64.urlsafe_b64decode(parts[1] + '=' * (-len(parts[1]) % 4)))
        return isinstance(payload, dict) and payload.get('role') == 'anon' and not payload.get('sub')
    except (ValueError, TypeError, AttributeError):
        return False


def anonymous_token(key, legacy_override=None):
    if legacy_override:
        if not jwt_is_anon(legacy_override): raise ValueError('legacy anon JWT required')
        return legacy_override
    if key.startswith('sb_publishable_'): return None
    if jwt_is_anon(key): return key
    raise ValueError('public key is neither publishable nor anon JWT')


def anonymous_probe_state(status, data):
    if denied(status, data, anonymous=True): return 'PASS'
    if status == 200: return 'FAIL'
    return 'BLOCKED'


def dashboard_contract(role, status, data):
    keys = {'sku','low','empty','value','expiry_days','expiring','expired','units','revenue','attention','activities','trend'}
    nested = {'attention':{'sku','name','stock','min_stock'},
              'activities':{'type','qty','name','created_at'},'trend':{'day','masuk','keluar','terjual'}}
    if status != 200 or not isinstance(data,dict) or set(data) != keys: return False
    if any(not isinstance(data.get(k),int) or isinstance(data[k],bool) for k in ('sku','low','empty','units','expiring','expired','expiry_days')): return False
    if role == 'staf' and (data['value'] is not None or data['revenue'] is not None): return False
    if role in ('owner','admin') and any(not isinstance(data[k],str) for k in ('value','revenue')): return False
    return all(isinstance(data[k],list) and all(isinstance(x,dict) and set(x)==v for x in data[k]) for k,v in nested.items())


def diagnostic(status, body):
    if status == 0: return 'network error'
    if status == 401: return f'HTTP 401, code {response_code(body)}: authentication failure / invalid credential'
    if status != 200: return f'HTTP {status}, code {response_code(body)}'
    if body == []: return 'empty result / missing fixture'
    return 'unexpected response contract / invalid resource ID'

def contains_financial(data):
    if isinstance(data, dict):
        return any(k in ('buy_price', 'unit_price') or contains_financial(v) for k, v in data.items())
    if isinstance(data, list):
        return any(contains_financial(item) for item in data)
    return False


class Runner:
    def __init__(self, base, key, api):
        self.base, self.key, self.api = base, key, api.rstrip('/')
        self.tokens, self.fixtures, self.controls = {}, {}, {}
        self.results = []
        self.anon_token = anonymous_token(key) if safe_public_key(key) else None

    def record(self, name, role, expected, state, actual):
        self.results.append((name, role, expected, state, actual))
        if (role, name) in planned_checks():
            print(f'{state} | {role} | {name} | expected: {expected} | actual: {actual}')

    def request(self, token, path, params=None, payload=None, api=False):
        if payload is not None and (not path.startswith('/rest/v1/rpc/') or path.rsplit('/', 1)[-1] not in READ_RPCS):
            raise ValueError('Only allowlisted read-only RPCs may use POST')
        try:
            if api:
                # FastAPI does not need the Supabase API key. The shared helper's
                # apikey header is public; use an empty value, never a secret key.
                return call(self.api, '', token, path, params=params)
            return call(self.base, self.key, token, path, params=params, payload=payload)
        except (OSError, TimeoutError, ValueError):
            return 0, None

    def check(self, name, role, expected, response, predicate, empty_block=False, allow_401=False):
        status, data = response
        actual = f'HTTP {status}, code {response_code(data)}'
        if status == 0 or status in (500, 502, 503, 504) or (status == 401 and response_code(data) != '42501' and not allow_401):
            state = 'BLOCKED'
        elif status >= 400 and contains_financial(data):
            state = 'FAIL'
        elif empty_block and status == 200 and data == []:
            state = 'BLOCKED'
        else:
            state = 'PASS' if predicate(status, data) else 'FAIL'
        self.record(name, role, expected, state, actual)
        return state

    def blocked(self, name, role, why):
        self.record(name, role, 'prasyarat tersedia', 'BLOCKED', why)

    def sign_in(self, role):
        email = input(f'Email {role}: ').strip()
        password = getpass.getpass(f'Password {role} (tersembunyi): ')
        try:
            status, data = call(self.base, self.key, None, '/auth/v1/token',
                                params={'grant_type': 'password'}, payload={'email': email, 'password': password})
        except (OSError, TimeoutError, ValueError):
            status, data = 0, None
        finally:
            email = password = None
        token = data.get('access_token') if status == 200 and isinstance(data, dict) else None
        data = None  # discard refresh token and entire login response
        if not isinstance(token, str) or not token:
            self.blocked('Auth dan validasi identitas', role, f'login gagal / tidak tersedia (HTTP {status})')
            return
        status, user = self.request(token, '/auth/v1/user')
        uid = user.get('id') if status == 200 and isinstance(user, dict) else None
        if not uuid_valid(uid):
            self.blocked('Auth dan validasi identitas', role, 'sesi atau identitas tidak valid')
            return
        status, rows = self.request(token, '/rest/v1/profiles', {'select': 'id,role', 'id': 'eq.' + uid})
        if status != 200 or not isinstance(rows, list) or len(rows) != 1 or rows[0].get('role') != role or rows[0].get('id') != uid:
            self.blocked('Auth dan validasi identitas', role, 'profil tidak tersedia atau role tidak cocok')
            return
        self.tokens[role] = token
        self.record('Auth dan validasi identitas', role, 'sesi valid dan role cocok', 'PASS', 'tervalidasi')

    def discover(self):
        token = self.tokens.get('owner')
        if not token:
            return

        def product(sku, label):
            params={'select':'id,sku','sku':'eq.'+sku,'limit':'2'}
            status,rows=self.request(token,'/rest/v1/products',params)
            if not (status==200 and isinstance(rows,list) and len(rows)==1 and
                    isinstance(rows[0],dict) and rows[0].get('sku')==sku and fixture_id('products',rows[0].get('id'))):
                print('INFO |',label,'| default:',diagnostic(status,rows))
                manual=input('UUID existing produk QA untuk '+label+' (Enter untuk lewati): ').strip()
                if not fixture_id('products',manual): return None
                status,rows=self.request(token,'/rest/v1/products',{'select':'id,sku','id':'eq.'+manual})
                if not (status==200 and isinstance(rows,list) and len(rows)==1 and isinstance(rows[0],dict)
                        and fixture_id('products',rows[0].get('id'))==fixture_id('products',manual)
                        and str(rows[0].get('sku','')).upper().startswith('QA-')):
                    print('BLOCKED |',label,'|',diagnostic(status,rows)); return None
            return fixture_id('products',rows[0]['id'])

        self.fixtures['products']=product('QA-013-ADM','produk utama')
        self.fixtures['batch_product']=product('QA-P3-001','produk batch')
        for name, key in (('Fixture produk','products'),('Fixture produk batch','batch_product')):
            if self.fixtures.get(key): self.record(name,'owner','produk QA ditemukan','PASS','fixture tersedia')
            else: self.blocked(name,'owner','missing fixture / invalid ID')
        for table in ('sales','product_batches','stock_movements'):
            product_id=self.fixtures.get('batch_product' if table=='product_batches' else 'products')
            if not product_id:
                self.blocked('Fixture '+table,'owner','produk fixture tidak tersedia'); continue
            params={'select':'id,product_id','product_id':'eq.'+product_id,'limit':'1'}
            status,rows=self.request(token,'/rest/v1/'+table,params)
            valid=lambda row: isinstance(row,dict) and fixture_id(table,row.get('id')) and row.get('product_id')==product_id
            manual_fid=None
            if not (status==200 and isinstance(rows,list) and len(rows)==1 and valid(rows[0])):
                print('INFO | fixture',table,'|',diagnostic(status,rows))
                manual=input('UUID existing '+table+' QA (Enter untuk lewati): ').strip()
                if not fixture_id(table,manual):
                    self.blocked('Fixture '+table,'owner','missing fixture / invalid ID'); continue
                manual_fid=fixture_id(table,manual)
                status,rows=self.request(token,'/rest/v1/'+table,{'select':'id,product_id','id':'eq.'+manual_fid})
            if status==200 and isinstance(rows,list) and len(rows)==1 and valid(rows[0]) and (manual_fid is None or fixture_id(table,rows[0]['id'])==manual_fid):
                self.fixtures[table]=fixture_id(table,rows[0]['id'])
                self.record('Fixture '+table,'owner','fixture produk cocok','PASS','fixture tersedia')
            else: self.blocked('Fixture '+table,'owner',diagnostic(status,rows))
        # Protected records must be explicitly identified by the user; never silently select business data.
        for table in RESTRICTED:
            raw=input('ID existing fixture QA '+table+' (Enter untuk lewati): ').strip()
            fid=fixture_id(table,raw)
            if fid is None:
                self.blocked('Fixture '+table,'owner','missing fixture / invalid resource ID'); continue
            status,rows=self.request(token,'/rest/v1/'+table,{'select':'id','id':'eq.'+fid})
            if status==200 and isinstance(rows,list) and len(rows)==1 and isinstance(rows[0],dict) and fixture_id(table,rows[0].get('id'))==fid:
                self.fixtures[table]=fid
                self.record('Fixture '+table,'owner','data tersedia','PASS','fixture tersedia')
            else: self.blocked('Fixture '+table,'owner',diagnostic(status,rows))

    def operational(self, role, token):
        for table, projection in (('products','id,sku,name,stock'), ('inventory_products_operational','id,sku,name,stock,stock_status'),
                                  ('sales','id,product_id,qty,sold_on'), ('product_batches','id,product_id,qty'),
                                  ('stock_movements','id,product_id,qty')):
            fixture = self.fixtures.get('products' if table == 'inventory_products_operational' else table)
            if not fixture:
                self.blocked('Operasional ' + table, role, 'fixture tidak tersedia')
                continue
            params = {'select': projection, 'id': 'eq.' + fixture}
            self.check('Operasional ' + table, role, 'satu fixture tanpa harga', self.request(token, '/rest/v1/' + table, params),
                       lambda s,d: s == 200 and isinstance(d,list) and len(d)==1 and d[0].get('id')==fixture and not contains_financial(d), True)
        fixture = self.fixtures.get('products')
        if fixture:
            for name, extra in (('filter', {'stock_status':'in.(habis,rendah,aman)'}), ('sort', {'order':'name.asc,id.asc'})):
                params = {'select':'id,stock_status', 'id':'eq.'+fixture, **extra}
                self.check('Produk '+name, role, 'fixture operasional ditemukan', self.request(token,'/rest/v1/inventory_products_operational',params),
                           lambda s,d: s==200 and isinstance(d,list) and len(d)==1 and d[0].get('id')==fixture, True)
        else:
            for name in ('filter','sort'): self.blocked('Produk '+name,role,'fixture tidak tersedia')

    def anonymous_operational(self):
        for table in ('products', 'inventory_products_operational', 'sales', 'product_batches', 'stock_movements'):
            fixture=self.fixtures.get('products' if table=='inventory_products_operational' else table)
            owner=self.tokens.get('owner')
            if not fixture or not owner:
                self.blocked('Anonymous operasional '+table,'anon','fixture atau kontrol Owner tidak tersedia'); continue
            params={'select':'id','id':'eq.'+fixture}
            status,rows=self.request(owner,'/rest/v1/'+table,params)
            if status!=200 or not isinstance(rows,list) or len(rows)!=1 or rows[0].get('id')!=fixture:
                self.blocked('Anonymous operasional '+table,'anon','kontrol Owner tidak tersedia'); continue
            self.check('Anonymous operasional '+table,'anon','RLS kosong atau permission denied',
                       self.request(self.anon_token,'/rest/v1/'+table,params),
                       lambda s,d:(s==200 and d==[]) or denied(s,d,anonymous=True))

    def financial(self, role, token):
        for table, field in (('products','buy_price'),('sales','unit_price'),('inventory_products','buy_price')):
            fid = self.fixtures.get('products' if table == 'inventory_products' else table)
            if not fid:
                self.blocked('Financial '+table,role,'fixture tidak tersedia'); continue
            for label, params in (('select', {'select':field,'id':'eq.'+fid}),
                                  ('filter', {'select':'id',field:'gte.0','id':'eq.'+fid}),
                                  ('sort', {'select':'id','order':field+'.asc','id':'eq.'+fid})):
                self.check(table+' '+label, role, '42501 permission denied', self.request(token,'/rest/v1/'+table,params),
                           lambda s,d: denied(s,d,anonymous=(role=='anon')))
            self.check(table+' wildcard',role,'denied atau tanpa kolom finansial',
                       self.request(token,'/rest/v1/'+table,{'select':'*','id':'eq.'+fid}),
                       lambda s,d: denied(s,d,anonymous=(role=='anon')) or
                         (s==200 and isinstance(d,list) and len(d)==1 and d[0].get('id')==fid and not contains_financial(d)), True)
        sale = self.fixtures.get('sales')
        if sale:
            self.check('Nested sales.products.buy_price',role,'42501 permission denied',
                       self.request(token,'/rest/v1/sales',{'select':'id,products(buy_price)','id':'eq.'+sale}),
                       lambda s,d:denied(s,d,anonymous=(role=='anon')))
        else: self.blocked('Nested financial',role,'fixture sales tidak tersedia')
        for rpc, table, idfield, fields in (('manager_product_financials','products','product_id',{'product_id','buy_price'}),
                 ('manager_sales_financials','sales','sale_id',{'sale_id','product_id','sold_on','unit_price'})):
            fid=self.fixtures.get(table)
            if not fid: self.blocked(rpc,role,'fixture tidak tersedia'); continue
            response=self.request(token,'/rest/v1/rpc/'+rpc,payload={'p_ids':[fid],'p_limit':1,'p_offset':0})
            if role in ('owner','admin'):
                self.check(rpc,role,'satu hasil dengan kolom yang diizinkan',response,
                           lambda s,d:s==200 and isinstance(d,list) and len(d)==1 and d[0].get(idfield)==fid and set(d[0])==fields,True)
            else:
                self.check(rpc,role,'42501 permission denied',response,lambda s,d:denied(s,d,anonymous=(role=='anon')))

    def dashboard(self, role, token):
        response=self.request(token,'/rest/v1/rpc/inventory_summary',payload={'p_days':7,'p_warning':30})
        def valid(s,d):
            if role == 'anon': return denied(s,d,anonymous=True)
            return dashboard_contract(role,s,d)
        self.check('Dashboard inventory_summary',role,'metrics sesuai role',response,valid)

    def restricted(self, anon_ok=True):
        for table in RESTRICTED:
            fid=self.fixtures.get(table)
            if not fid:
                for role in ('owner','admin','staf','anon'): self.blocked('Resource '+table,role,'fixture positif tidak tersedia')
                continue
            controls=True
            for role in ('owner','admin'):
                token=self.tokens.get(role)
                if not token: self.blocked('Resource '+table,role,'role tidak tervalidasi'); controls=False; continue
                response=self.request(token,'/rest/v1/'+table,{'select':'id','id':'eq.'+fid})
                state=self.check('Resource '+table,role,'fixture manager terlihat',response,
                                 lambda s,d:s==200 and isinstance(d,list) and len(d)==1 and fixture_id(table,d[0].get('id'))==fid,True)
                controls &= state=='PASS'
            for role in ('staf','anon'):
                if not controls or (role=='staf' and role not in self.tokens) or (role=='anon' and not anon_ok):
                    self.blocked('Resource '+table,role,'positive control atau role belum tersedia'); continue
                response=self.request(self.anon_token if role=='anon' else self.tokens.get(role),'/rest/v1/'+table,{'select':'id','id':'eq.'+fid})
                self.check('Resource '+table,role,'RLS kosong atau permission denied',response,
                           lambda s,d:(s==200 and d==[]) or denied(s,d,anonymous=(role=='anon')))

    def fastapi(self):
        for role in ('owner','admin','staf'):
            token=self.tokens.get(role)
            if not token:
                self.blocked('FastAPI role checks',role,'role tidak tervalidasi'); continue
            for resource, table, field in (('products','products','buy_price'),('sales','sales','unit_price')):
                fid=self.fixtures.get(table)
                if not fid: self.blocked('FastAPI '+resource,role,'fixture tidak tersedia'); continue
                response=self.request(token,'/'+resource+'/'+fid,api=True)
                def valid(s,d):
                    if s!=200 or not isinstance(d,dict) or d.get('id')!=fid: return False
                    return field in d and d[field] is not None if role in ('owner','admin') else not contains_financial(d)
                self.check('FastAPI '+resource,role,'fixture dan fields sesuai role',response,valid)
            for path in ('users','audit-logs','agent/runs','purchase-orders'):
                response=self.request(token,'/'+path,api=True)
                self.check('FastAPI '+path,role,'manager 200; staf 403',response,
                           lambda s,d: (s==200 if role in ('owner','admin') else s==403 and not contains_financial(d)))
        for path in ('products','users','agent/runs'):
            response=self.request(None,'/'+path,api=True)
            self.check('FastAPI unauth '+path,'anon','HTTP 401 tanpa data finansial',response,
                       lambda s,d:s==401 and not contains_financial(d), allow_401=True)

    def finish(self):
        seen={(role,name) for name,role,_,_,_ in self.results}
        for role,name in sorted(planned_checks()-seen):
            self.blocked(name,role,'prasyarat role, fixture, atau konteks tidak tersedia')
        self.results=[row for row in self.results if (row[1],row[0]) in planned_checks()]
        counts={state:sum(row[3]==state for row in self.results) for state in ('PASS','FAIL','BLOCKED')}
        print('\nRingkasan per role:')
        for role in ('owner','admin','staf','anon'):
            group=[row for row in self.results if row[1]==role]
            print(role.upper(), '|', ' | '.join(state+': '+str(sum(row[3]==state for row in group)) for state in ('PASS','FAIL','BLOCKED')))
        prerequisites=[row for row in self.results if row[0].startswith('Fixture ') or row[0] in ('Auth dan validasi identitas','Anonymous context')]
        assertions=[row for row in self.results if row not in prerequisites]
        print('Prasyarat:',len(prerequisites),'| Security assertions:',len(assertions))
        print('Jumlah:',len(self.results),' | PASS:',counts['PASS'],' | FAIL:',counts['FAIL'],' | BLOCKED:',counts['BLOCKED'])
        print('Hanya metadata hasil ditampilkan; tidak ada token, harga, atau respons mentah.')
        print('Concurrency dan forced rollback: BLOCKED; tes write PostgreSQL tidak dijalankan.')
        return 1 if counts['FAIL'] else 2 if counts['BLOCKED'] else 0


def main():
    settings=config()
    backend_url=settings.get('SUPABASE_URL','').rstrip('/')
    frontend_url=settings.get('VITE_SUPABASE_URL','').rstrip('/')
    if backend_url and frontend_url and backend_url.lower()!=frontend_url.lower():
        raise SystemExit('BLOCKED: URL Supabase backend dan frontend berbeda; selaraskan konfigurasi sebelum login.')
    base=(backend_url or frontend_url or input('Supabase URL (https://<project>.supabase.co): ').strip()).rstrip('/')
    key=settings.get('SUPABASE_ANON_KEY') or settings.get('VITE_SUPABASE_ANON_KEY') or getpass.getpass('Supabase public/anon API key: ').strip()
    api=(settings.get('VITE_API_URL') or 'http://127.0.0.1:8000/api/v1').rstrip('/')
    if not safe_supabase_url(base): raise SystemExit('BLOCKED: Supabase URL harus HTTPS pada domain project supabase.co tanpa path.')
    if not safe_public_key(key): raise SystemExit('BLOCKED: gunakan hanya publishable key atau JWT anon; service key ditolak.')
    if not safe_api_url(api):
        print('FastAPI yang dikonfigurasi bukan localhost. Masukkan URL lokal terpercaya.')
        api=input('FastAPI URL [http://127.0.0.1:8000/api/v1]: ').strip() or 'http://127.0.0.1:8000/api/v1'
        if not safe_api_url(api): raise SystemExit('BLOCKED: FastAPI harus localhost untuk melindungi token.')
    print('Target Supabase:', urlparse(base).hostname, '| FastAPI: localhost. Password tidak disimpan.')
    r=Runner(base,key,api)
    for role in ('owner','admin','staf'): r.sign_in(role)
    r.discover()
    root_status,root_body=r.request(r.anon_token,'/rest/v1/')
    print('API root diagnostic:',f'HTTP {root_status}, code {response_code(root_body)}', '(tidak digunakan untuk membuktikan role)')
    # Public key only for modern keys; legacy anon JWT is sent as Bearer.
    # This read-only denial probe reaches PostgreSQL without relying on API root.
    response=r.request(r.anon_token,'/rest/v1/rpc/manager_product_financials',
                       payload={'p_ids':[], 'p_limit':1, 'p_offset':0})
    anon_status,anon_body=response
    anon_ok=anonymous_probe_state(anon_status,anon_body)=='PASS'
    if not anon_ok and anon_status != 200:
        print('Anonymous probe:',diagnostic(anon_status,anon_body),'- role anon belum terbukti')
        if key.startswith('sb_publishable_'):
            override=getpass.getpass('Legacy anon JWT jika tersedia (Enter untuk lewati): ').strip()
            if override:
                try:
                    r.anon_token=anonymous_token(key,override)
                    anon_status,anon_body=r.request(r.anon_token,'/rest/v1/rpc/manager_product_financials',
                        payload={'p_ids':[], 'p_limit':1, 'p_offset':0})
                    anon_ok=anonymous_probe_state(anon_status,anon_body)=='PASS'
                except ValueError:
                    print('Anonymous probe: invalid legacy anon JWT format/role')
                finally:
                    override=None
    r.record('Anonymous context','anon','public credential diterima, RPC ditolak 42501',
             anonymous_probe_state(anon_status,anon_body),f'HTTP {anon_status}, code {response_code(anon_body)}')
    if anon_ok:
        r.anonymous_operational()
    for role in ('owner','admin','staf','anon'):
        if role=='anon' and not anon_ok: continue
        if role!='anon' and role not in r.tokens: continue
        token=r.anon_token if role=='anon' else r.tokens[role]
        if role!='anon': r.operational(role,token)
        r.financial(role,token)
        r.dashboard(role,token)
    r.restricted(anon_ok=anon_ok)
    r.fastapi()
    return r.finish()


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (KeyboardInterrupt, EOFError):
        print('\nBLOCKED: dihentikan oleh pengguna; tes belum lengkap.')
        sys.exit(2)
