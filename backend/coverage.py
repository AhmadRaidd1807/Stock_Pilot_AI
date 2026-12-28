"""Validation and per-product coverage evaluation for the atomic snapshot RPC."""
from datetime import date, datetime, timedelta, timezone
from uuid import UUID

STATUSES={'unverified','confirmed','invalidated','revoked'}

def validate_snapshot(data, ids, start, end):
    if not isinstance(data,dict) or set(data)!={'scope','start','end','products','coverage','sales'} or data.get('scope')!='single_store_all_channels' or data['start']!=start.isoformat() or data['end']!=end.isoformat(): raise ValueError('snapshot contract')
    if start>end or (end-start).days>=90 or not ids or len(ids)>50:
        raise ValueError('snapshot bounds')
    normalized=[str(UUID(str(item))) for item in ids]
    if len(set(normalized))!=len(ids) or normalized!=ids: raise ValueError('duplicate or invalid product ids')
    coverage=data['coverage']; sales=data['sales']
    if not isinstance(coverage,list) or len(coverage)>90 or not isinstance(sales,list) or len(sales)>len(ids)*90: raise ValueError('snapshot size')
    products=data['products']
    if not isinstance(products,list) or len(products)!=len(ids): raise ValueError('product snapshot size')
    created={}
    for item in products:
        if not isinstance(item,dict) or set(item)!={'id','created_at'}: raise ValueError('product snapshot contract')
        pid=str(UUID(str(item['id'])))
        stamp=datetime.fromisoformat(item['created_at'].replace('Z','+00:00'))
        if pid not in ids or pid in created or stamp.tzinfo is None: raise ValueError('product snapshot identity')
        created[pid]=stamp
    c={}; seen=set(); grouped={item:[] for item in ids}
    for item in coverage:
        if not isinstance(item,dict) or set(item)!={'date','status','revision','sales_revision'}: raise ValueError('coverage contract')
        d=date.fromisoformat(item['date'])
        if d<start or d>end or d in c or item['status'] not in STATUSES: raise ValueError('coverage date or status')
        if any(not isinstance(item[k],int) or isinstance(item[k],bool) or item[k]<0 for k in ('revision','sales_revision')): raise ValueError('coverage revision')
        rev,sales_rev=item['revision'],item['sales_revision']
        if rev<sales_rev or (item['status']=='unverified' and rev!=sales_rev) or (item['status']!='unverified' and rev<=sales_rev):
            raise ValueError('inconsistent revision')
        if item['status']=='invalidated' and sales_rev<1: raise ValueError('invalidated without sales revision')
        if item['status']=='revoked' and rev<2: raise ValueError('revoked without prior confirmation')
        c[d]={'status':item['status'],'revision':rev,'sales_revision':sales_rev,'present':True}
    for item in sales:
        if not isinstance(item,dict) or set(item)!={'product_id','sold_on','qty'}: raise ValueError('sales contract')
        pid=str(UUID(str(item['product_id']))); day=date.fromisoformat(item['sold_on']); qty=item['qty']
        if pid not in grouped or not start<=day<=end or (pid,day) in seen or not isinstance(qty,int) or isinstance(qty,bool) or qty<=0: raise ValueError('sales aggregate')
        seen.add((pid,day)); grouped[pid].append({'sold_on':day.isoformat(),'qty':qty})
    return c,grouped,created

def evaluate(coverage, product, start, end):
    created=datetime.fromisoformat(product['created_at'].replace('Z','+00:00'))
    if created.tzinfo is None: raise ValueError('missing timezone')
    created=created.astimezone(timezone(timedelta(hours=7))).date()
    first=max(start,created+timedelta(days=1))
    count=max(0,(end-first).days+1)
    evidence=[{'date':(first+timedelta(days=i)).isoformat(), **coverage.get(first+timedelta(days=i),
              {'status':'unverified','revision':0,'sales_revision':0,'present':False})} for i in range(count)]
    days=[row['status'] for row in evidence]
    confirmed=days.count('confirmed'); invalidated=days.count('invalidated')
    return {'confirmed_coverage_days':confirmed,'coverage_gap_count':count-confirmed,
        'coverage_ratio':format(confirmed/count,'.4f') if count else None,
        'invalidated_coverage_days':invalidated,'coverage_snapshot':'atomic_rpc','coverage_evidence':evidence,
        'verified':bool(count and confirmed==count)}
