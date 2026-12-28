"""Read-only dashboard role behavior using explicit valid user JWTs.

Requires TEST_SUPABASE_URL, TEST_SUPABASE_ANON_KEY and TEST_OWNER_TOKEN,
TEST_ADMIN_TOKEN, TEST_STAFF_TOKEN, supplied privately via environment variables.
Only Auth user/profile GET and STABLE inventory_summary RPC calls are made.
Do not paste or share tokens. Invoke against an approved target after review.
"""
import json
import os
import urllib.error
import urllib.parse
import urllib.request


def request(base, key, token, path, payload=None):
    headers={'apikey':key, 'Authorization':'Bearer '+token}
    if payload is not None: headers['Content-Type']='application/json'
    req=urllib.request.Request(base.rstrip('/')+path,
        data=json.dumps(payload).encode() if payload is not None else None, headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=15) as response:
            return response.status,json.load(response)
    except urllib.error.HTTPError as error:
        return error.code,None


def main():
    names=('TEST_SUPABASE_URL','TEST_SUPABASE_ANON_KEY','TEST_OWNER_TOKEN','TEST_ADMIN_TOKEN','TEST_STAFF_TOKEN')
    missing=[n for n in names if not os.environ.get(n)]
    if missing: raise SystemExit('Missing environment variable names: '+', '.join(missing))
    base,key=os.environ['TEST_SUPABASE_URL'],os.environ['TEST_SUPABASE_ANON_KEY']
    failures=[]
    keys={'sku','low','empty','value','expiry_days','expiring','expired','units','revenue','attention','activities','trend'}
    nested={'attention':{'sku','name','stock','min_stock'},'activities':{'type','qty','name','created_at'},'trend':{'day','masuk','keluar','terjual'}}
    for role in ('owner','admin','staf'):
        token=os.environ['TEST_'+('STAFF' if role=='staf' else role.upper())+'_TOKEN']
        status,user=request(base,key,token,'/auth/v1/user')
        if status!=200 or not isinstance(user,dict) or not user.get('id'):
            failures.append(role+': invalid auth session; authorization not tested'); continue
        path='/rest/v1/profiles?'+urllib.parse.urlencode({'select':'id,role','id':'eq.'+user['id']})
        status,profiles=request(base,key,token,path)
        if status!=200 or not isinstance(profiles,list) or len(profiles)!=1 or profiles[0].get('role')!=role:
            failures.append(role+': verified profile role mismatch'); continue
        status,data=request(base,key,token,'/rest/v1/rpc/inventory_summary',{'p_days':7,'p_warning':30})
        if status!=200 or not isinstance(data,dict):
            failures.append(role+': dashboard RPC failed'); continue
        if set(data)!=keys: failures.append(role+': unexpected dashboard keys')
        for field,allowed in nested.items():
            if not isinstance(data.get(field),list) or any(not isinstance(row,dict) or set(row)!=allowed for row in data[field]):
                failures.append(role+': invalid '+field+' fields')
        if role=='staf' and (data.get('value') is not None or data.get('revenue') is not None):
            failures.append(role+': financial totals disclosed')
        if role!='staf' and (not isinstance(data.get('value'),str) or not isinstance(data.get('revenue'),str)):
            failures.append(role+': financial totals missing')
        for args in ({'p_days':None,'p_warning':30},{'p_days':0,'p_warning':30},{'p_days':7,'p_warning':None}):
            status,_=request(base,key,token,'/rest/v1/rpc/inventory_summary',args)
            if status not in (400,422): failures.append(role+': invalid input not rejected')
    if failures:
        for failure in failures: print('FAIL:',failure)
        raise SystemExit(1)
    print('PASS: valid account role and response contracts. Anon, RLS scope, future dates and privilege revocation require separate verification.')


if __name__=='__main__': main()
