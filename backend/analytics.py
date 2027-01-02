"""Bounded read-only analytics over caller-scoped PostgREST data."""
from collections import defaultdict
from statistics import median
import os
import re
from datetime import date, datetime, timedelta, timezone
from typing import Annotated, Literal
from uuid import UUID
from decimal import Decimal, ROUND_HALF_UP
from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator

if __package__:
    from .security import Caller, Headers
    from .operations import rest, attach_financials, pattern, add_dates, summary as operational_summary, DashboardSummary
    from .analytics_engine import calculate, expiry_status, stock_status as classify_stock
    from .analytics_policy import DEFAULT_POLICY
    from .coverage import validate_snapshot, evaluate
else:
    from security import Caller, Headers
    from operations import rest, attach_financials, pattern, add_dates, summary as operational_summary, DashboardSummary
    from analytics_engine import calculate, expiry_status, stock_status as classify_stock
    from analytics_policy import DEFAULT_POLICY
    from coverage import validate_snapshot, evaluate

router=APIRouter(prefix='/api/v1/analytics',tags=['analytics'])
PAGE=DEFAULT_POLICY.related_page_size
MAX_ROWS=DEFAULT_POLICY.max_related_rows

class DailyRecorded(BaseModel):
    model_config=ConfigDict(extra='forbid')
    day: date
    qty: int

class BacktestMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    status: Literal['insufficient_data','evaluated']
    method: str | None
    samples: int
    mae: str | None
    rmse: str | None
    wape: str | None
    bias: str | None

class DemandMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    recorded_total: int
    transaction_count: int | None
    daily_recorded: list[DailyRecorded]
    observed_daily_estimate: str | None
    observed_weekly_estimate: str | None
    variability_observed: str | None
    sales_days: int
    recorded_non_sales_days: int
    days_since_last_recorded_sale: int | None
    days_since_last_sale_in_window: int | None
    observed_trend: Literal['up','down','flat','unknown']
    trend: Literal['up','down','flat','unknown']
    first_recorded_sale_in_window: str | None
    last_recorded_sale_in_window: str | None
    last_recorded_sale_all_history: str | None
    last_sale_all_history_status: Literal['known','no_recorded_sale','not_found_in_bounded_scan']
    observed_total_in_effective_window: int
    observed_selling_days: int
    observed_per_calendar_day: str | None
    observed_per_sales_day: str | None

class InventoryMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    stock: int
    min_stock: int
    days_of_cover: str | None
    stockout_date_current_stock_only: str | None
    stockout_before_lead_time: bool | None
    incoming_aware_stockout_date: str | None

class ForecastMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    horizon_days: int
    forecast_7: str | None
    forecast_14: str | None
    forecast_30: str | None
    backtest: BacktestMetrics
    baseline_comparison: list[BacktestMetrics] = Field(default_factory=list)
    daily: str | None
    total: str | None
    method: str | None
    confidence: str

class RiskMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    out_of_stock: bool
    at_or_below_minimum: bool
    supplier_missing: bool
    score: int | None
    category: Literal['critical','high','medium','low','unknown']
    explanation: str

class ProcurementMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    ordered_remaining: int
    draft_proposed: int
    approved_unordered: int
    eta: str | None
    inventory_position: int
    lead_time_days: int | None
    moq: int | None
    safety_stock: str | None
    reorder_point: str | None
    target_stock: str | None
    trigger: bool | None
    raw_quantity: int | None
    recommended_quantity: int | None
    cost_basis: str
    estimated_cost: str | None
    inventory_value: str

class CoverageEvidence(BaseModel):
    model_config=ConfigDict(extra='forbid')
    date: date
    status: Literal['unverified','confirmed','invalidated','revoked']
    revision: int
    sales_revision: int
    present: bool

class DataQualityDetails(BaseModel):
    model_config=ConfigDict(extra='forbid')
    product_creation_date: str
    product_age_days: int
    observed_period_start: str | None
    observed_days: int
    recording_coverage: Literal['coverage_unverified','verified_history']
    forecast_eligible: bool
    forecast_reason: str
    recommendation_eligible: bool
    recommendation_reason: str
    historical_stock_availability: Literal['unknown']
    verified_zero_sales: bool
    partial_current_day_included: bool
    confirmed_coverage_days: int | None
    coverage_gap_count: int | None
    coverage_ratio: str | None
    invalidated_coverage_days: int | None
    coverage_snapshot: Literal['atomic_rpc','unavailable']
    coverage_evidence: list[CoverageEvidence]

class ExpiryBatch(BaseModel):
    model_config=ConfigDict(extra='forbid')
    id: UUID
    batch_code: str
    expiry_date: date
    qty: int
    category: Literal['expired','within_7','within_14','within_30','later']

class ExpiryMetrics(BaseModel):
    model_config=ConfigDict(extra='forbid')
    expired_qty: int
    within_7_qty: int
    within_14_qty: int
    within_30_qty: int
    earliest_upcoming: date | None
    possible_stock_inconsistency: bool
    batches: list[ExpiryBatch]
    current_cost_value_at_risk: str | None = None

class AnalyticsItem(BaseModel):
    model_config=ConfigDict(extra='forbid')
    product_id: UUID
    sku: str
    name: str
    unit: str
    category: str | None
    supplier_id: UUID | None
    period_start: str
    period_end: str
    as_of: str
    data_quality: str
    coverage_days: int | None
    method: str
    assumptions: list[str]
    warnings: list[str]
    reason_codes: list[str]
    quality_flags: list[str]
    quality_details: DataQualityDetails
    demand: DemandMetrics
    inventory: InventoryMetrics
    forecast: ForecastMetrics
    risk: RiskMetrics
    expiry: ExpiryMetrics
    procurement: ProcurementMetrics | None = None

class AnalyticsPage(BaseModel):
    total_products: int | None = None
    items: list[AnalyticsItem]
    offset: int
    limit: int
    has_more: bool
    warnings: list[str]

def checked_range(value, offset, row_count):
    match=re.fullmatch(r'(?:([0-9]+)-([0-9]+)|\*)/([0-9]+)', value or '')
    if not match: raise HTTPException(502,'Rentang data analytics tidak valid.')
    first,last,total=match.groups(); total=int(total)
    if row_count==0:
        if first is not None or offset < total: raise HTTPException(502,'Halaman data analytics tidak lengkap.')
    elif first is None or int(first)!=offset or int(last)!=offset+row_count-1 or int(last)>=total:
        raise HTTPException(502,'Rentang data analytics tidak konsisten.')
    return total

async def counted_page(request, headers, table, params):
    response=await request.app.state.client.request('GET','/rest/v1/'+table,
        headers={**headers,'Prefer':'count=exact'},params=params)
    if not response.is_success:
        raise HTTPException(503 if response.status_code in (503,504) else 502,'Pembacaan analytics database gagal.')
    try: page=response.json()
    except ValueError: raise HTTPException(502,'Respons analytics database tidak valid.') from None
    if not isinstance(page,list) or len(page)>params['limit'] or any(not isinstance(row,dict) for row in page):
        raise HTTPException(502,'Respons analytics database tidak valid.')
    total=checked_range(response.headers.get('content-range',''),params['offset'],len(page))
    return page,total

async def read_bounded(request, headers, table, params, *, cap=MAX_ROWS):
    rows=[]; seen=set(); expected=None
    while True:
        page,total=await counted_page(request,headers,table,{**params,'offset':len(rows),'limit':min(PAGE,max(1,cap-len(rows)+1))})
        if total>cap: raise HTTPException(422,'Terlalu banyak data untuk analytics; perkecil halaman atau periode.')
        if expected is not None and total!=expected: raise HTTPException(409,'Data analytics berubah saat dibaca; coba kembali.')
        expected=total
        for row in page:
            try: uid=str(UUID(str(row['id'])))
            except (KeyError,ValueError,TypeError,AttributeError): raise HTTPException(502,'Identitas data analytics tidak valid.') from None
            if uid in seen: raise HTTPException(502,'Identitas data analytics duplikat.')
            seen.add(uid)
        rows.extend(page)
        if len(rows)==total: return rows
        if not page or len(rows)>total: raise HTTPException(502,'Halaman data analytics tidak lengkap.')

JAKARTA = timezone(timedelta(hours=7))


def analytics_period(days, today, start=None, end=None, *, completed=True):
    """Inclusive Jakarta dates; return the effective width for the engine."""
    latest = today - timedelta(days=1) if completed else today
    if start is None and end is None:
        if not 1 <= days <= 90:
            raise HTTPException(422, 'Periode harus 1 sampai 90 hari.')
        return latest - timedelta(days=days-1), latest, days
    if start is None or end is None or start > end:
        raise HTTPException(422, 'Tanggal awal dan akhir wajib diisi dan berurutan.')
    if end > latest:
        raise HTTPException(422, 'Tanggal akhir harus hari Jakarta yang sudah selesai.' if completed
                            else 'Tanggal akhir tidak boleh melewati hari Jakarta saat ini.')
    width = (end-start).days+1
    if width > 90:
        raise HTTPException(422, 'Rentang tanggal maksimal 90 hari.')
    return start, end, width


async def fetch(request, headers, caller, days, horizon, limit, offset, q='', category=None, supplier_id=None, sort='name', product_id=None, *, start=None, end=None, stock_status=None, product_ids=None, include_agent_cost=False):
    if start is None and end is None and days not in (7,14,30,60,90): raise HTTPException(422,'Periode harus 7, 14, 30, 60, atau 90 hari.')
    now=datetime.now(JAKARTA); current_day=now.date(); start,today,days=analytics_period(days,current_day,start,end)
    params={'select':'id,sku,name,category,unit,supplier_id,min_stock,stock,created_at',
            'order':sort+'.asc,id.asc','limit':limit+1,'offset':offset}
    if product_id: params['id']='eq.'+str(product_id)
    if product_ids: params['id']='in.('+','.join(str(UUID(str(i))) for i in product_ids)+')'
    if q.strip(): params['or']='(sku.ilike.'+pattern(q.strip())+',name.ilike.'+pattern(q.strip())+')'
    if category: params['category']='eq.'+category
    if supplier_id: params['supplier_id']='eq.'+str(supplier_id)
    if stock_status: params['stock_status']='eq.'+stock_status
    rows,total_products=await counted_page(request,headers,'inventory_products_operational',params)
    needed=min(limit+1,max(0,total_products-offset))
    if len(rows)<needed: raise HTTPException(502,'Halaman produk analytics tidak lengkap.')
    try: page_ids=[str(UUID(str(row['id']))) for row in rows]
    except (KeyError,ValueError,TypeError,AttributeError): raise HTTPException(502,'Identitas produk tidak valid.') from None
    if len(page_ids)!=len(set(page_ids)): raise HTTPException(502,'Produk duplikat pada halaman analytics.')
    more=offset+limit<total_products; rows=rows[:limit]
    if not rows: return {'items':[],'limit':limit,'offset':offset,'has_more':False,'total_products':total_products,'warnings':[]}
    try:
        ids=[str(UUID(str(row['id']))) for row in rows]
        supplier_ids=sorted({str(UUID(str(row['supplier_id']))) for row in rows if row.get('supplier_id')})
    except (ValueError,TypeError,KeyError): raise HTTPException(502,'Identitas data analytics tidak valid.') from None
    if len(ids)!=len(set(ids)): raise HTTPException(502,'Produk duplikat pada halaman analytics.')
    if product_id and ids != [str(product_id)]: raise HTTPException(502,'Respons produk tidak cocok.')
    for row in rows:
        if any(not isinstance(row.get(field),int) or isinstance(row[field],bool) or row[field]<0 for field in ('stock','min_stock')):
            raise HTTPException(502,'Jumlah stok analytics tidak valid.')
    snapshot_coverage=None
    snapshot_missing=not trusted_coverage_enabled()
    snapshot=None
    try:
        if not snapshot_missing:
            snapshot=await rest(request,headers,'POST','rpc/sales_coverage_snapshot',
            json={'p_ids':ids,'p_start':start.isoformat(),'p_end':today.isoformat()})
    except HTTPException as error:
        # Only a missing, not-yet-deployed RPC permits unverified descriptive reads.
        if error.status_code!=502 or '[PGRST202]' not in str(error.detail): raise
        snapshot=None
        snapshot_missing=True
    if not snapshot_missing:
        try:
            snapshot_coverage,by_product,snapshot_created=validate_snapshot(snapshot,ids,start,today)
            for row in rows:
                original=datetime.fromisoformat(row['created_at'].replace('Z','+00:00'))
                if original.tzinfo is None or original != snapshot_created[row['id']]:
                    raise ValueError('product creation changed during read')
        except (ValueError,TypeError,KeyError,OverflowError): raise HTTPException(502,'Snapshot coverage tidak valid.') from None
    else:
        sales=await read_bounded(request,headers,'sales',{'select':'id,product_id,qty,sold_on',
           'product_id':'in.('+','.join(ids)+')','and':'(sold_on.gte.'+start.isoformat()+',sold_on.lte.'+today.isoformat()+')','order':'sold_on.asc,id.asc'})
        by_product=defaultdict(list)
        for row in sales:
            if row.get('product_id') not in ids or not isinstance(row.get('qty'),int) or isinstance(row['qty'],bool) or row['qty']<=0:
                raise HTTPException(502,'Respons penjualan analytics tidak valid.')
            by_product[row['product_id']].append(row)
    batches=await read_bounded(request,headers,'product_batches',{'select':'id,product_id,batch_code,expiry_date,qty',
        'product_id':'in.('+','.join(ids)+')','order':'id.asc'})
    batches_by_product=defaultdict(list)
    for batch in batches:
        if (batch.get('product_id') not in ids or not isinstance(batch.get('qty'),int)
            or isinstance(batch['qty'],bool) or batch['qty']<0 or not isinstance(batch.get('batch_code'),str)):
            raise HTTPException(502,'Respons batch analytics tidak valid.')
        try: expiry_day=date.fromisoformat(batch['expiry_date'])
        except (KeyError,ValueError,TypeError): raise HTTPException(502,'Tanggal batch analytics tidak valid.') from None
        if batch['qty']>0:
            days_left=(expiry_day-current_day).days
            category=('expired' if expiry_status(days_left,30)=='expired' else 'within_7' if days_left<=7 else
                      'within_14' if days_left<=14 else 'within_30' if days_left<=30 else 'later')
            batches_by_product[batch['product_id']].append({'id':batch['id'],'batch_code':batch['batch_code'],
                'expiry_date':expiry_day,'qty':batch['qty'],'category':category})
    # A single bounded batch, sorted newest first, avoids per-product last-sale queries.
    latest_rows,latest_total=await counted_page(request,headers,'sales',{
        'select':'id,product_id,sold_on','product_id':'in.('+','.join(ids)+')',
        'sold_on':'lte.'+current_day.isoformat(),'order':'sold_on.desc,id.desc','offset':0,'limit':PAGE})
    latest_by_product={}; seen_latest=set(); previous_date=None
    for row in latest_rows:
        try:
            sale_id=str(UUID(str(row['id'])))
            sold_date=date.fromisoformat(row['sold_on'])
        except (ValueError,TypeError,KeyError,AttributeError): raise HTTPException(502,'Riwayat tanggal penjualan tidak valid.') from None
        if row.get('product_id') not in ids or sale_id in seen_latest or sold_date>current_day or (previous_date is not None and sold_date>previous_date):
            raise HTTPException(502,'Urutan riwayat penjualan tidak valid.')
        seen_latest.add(sale_id); previous_date=sold_date
        latest_by_product.setdefault(row['product_id'],sold_date)
    suppliers={}
    if supplier_ids:
        values=await read_bounded(request,headers,'suppliers',{'select':'id,name,lead_time_days,moq','id':'in.('+','.join(supplier_ids)+')','order':'id.asc'})
        for supplier in values:
            if supplier['id'] not in supplier_ids or any(not isinstance(supplier.get(field),int) or isinstance(supplier[field],bool) or supplier[field]<minimum for field,minimum in (('lead_time_days',0),('moq',1))):
                raise HTTPException(502,'Respons supplier analytics tidak valid.')
        suppliers={x['id']:x for x in values}
    manager=caller.role in ('owner','admin')
    outstanding=defaultdict(lambda:{'remaining':0,'proposed':0,'awaiting_order':0})
    if manager:
        rows=await attach_financials(request,headers,rows,'products')
        incoming=await read_bounded(request,headers,'po_outstanding',{'select':'id,product_id,remaining,proposed,awaiting_order','product_id':'in.('+','.join(ids)+')','order':'id.asc'})
        for item in incoming:
            if item.get('product_id') not in ids: raise HTTPException(502,'Respons procurement analytics tidak valid.')
            for field in ('remaining','proposed','awaiting_order'):
                value=item.get(field)
                if not isinstance(value,int) or isinstance(value,bool) or value<0: raise HTTPException(502,'Jumlah procurement tidak valid.')
                outstanding[item['product_id']][field]+=value
    try:
        items=[]
        for row in rows:
            coverage=evaluate(snapshot_coverage,row,start,today) if snapshot_coverage is not None else {
                'confirmed_coverage_days':None,'coverage_gap_count':None,'coverage_ratio':None,
                'invalidated_coverage_days':None,'coverage_snapshot':'unavailable','coverage_evidence':[],'verified':False}
            item=calculate(row,by_product[row['id']],suppliers.get(row.get('supplier_id')),
                outstanding[row['id']] if manager else None,today,days,horizon,
                review_days=DEFAULT_POLICY.review_days,buffer_days=DEFAULT_POLICY.buffer_days,
                reference_date=current_day,min_completed_days=DEFAULT_POLICY.min_completed_days,
                min_sales_days=DEFAULT_POLICY.min_sales_days,coverage_verified=coverage['verified'])
            item['quality_details'].update({k:v for k,v in coverage.items() if k!='verified'})
            active=batches_by_product[row['id']]
            buckets={name:sum(batch['qty'] for batch in active if batch['category']==name)
                     for name in ('expired','within_7','within_14','within_30')}
            upcoming=[batch['expiry_date'] for batch in active if batch['category']!='expired']
            expiry={**{name+'_qty':value for name,value in buckets.items()},
                'earliest_upcoming':min(upcoming) if upcoming else None,
                'possible_stock_inconsistency':sum(batch['qty'] for batch in active)>row['stock'],'batches':active}
            if manager:
                risk_qty=sum(buckets.values())
                expiry['current_cost_value_at_risk']=str((Decimal(str(row['buy_price']))*risk_qty).quantize(Decimal('0.01'),rounding=ROUND_HALF_UP))
            item['expiry']=expiry
            if manager and include_agent_cost:
                item['agent_unit_cost']=row['buy_price']
                item['agent_supplier_name']=suppliers.get(row.get('supplier_id'),{}).get('name')
            items.append(item)
    except (KeyError,ValueError,TypeError,ArithmeticError,OverflowError):
        raise HTTPException(502,'Data sumber analytics tidak valid.') from None
    for item in items:
        item['as_of']=now.isoformat()
        last=latest_by_product.get(item['product_id'])
        item['demand']['last_recorded_sale_all_history']=last.isoformat() if last else None
        item['demand']['days_since_last_recorded_sale']=(current_day-last).days if last else None
        item['demand']['last_sale_all_history_status']='known' if last else 'no_recorded_sale' if len(latest_rows)==latest_total else 'not_found_in_bounded_scan'
    return {'items':items,'limit':limit,'offset':offset,'has_more':more,'total_products':total_products,
            'warnings':['Produk, supplier, dan stok dibaca melalui beberapa permintaan dan bukan snapshot transaksi tunggal.',
                        'Coverage dan penjualan cocok dalam satu snapshot RPC.' if snapshot_coverage is not None else 'Coverage belum tersedia; histori belum terverifikasi.',
                        'ETA dan ketersediaan stok historis belum terverifikasi.']}

@router.get('/products',response_model=AnalyticsPage,response_model_exclude_unset=True)
async def products(request: Request, caller: Caller, headers: Headers,
    days: Annotated[int,Query(ge=7,le=90)]=30, horizon: Annotated[int,Query(ge=1,le=90)]=14,
    limit: Annotated[int,Query(ge=1,le=50)]=25, offset: Annotated[int,Query(ge=0,le=10000)]=0,
    q: Annotated[str,Query(max_length=200)]='', category: Annotated[str|None,Query(max_length=240)]=None,
    supplier_id: UUID|None=None, sort: Literal['name','sku','stock']='name', start: date|None=None, end: date|None=None,
    stock_status: Literal['habis','rendah','aman']|None=None):
    return await fetch(request,headers,caller,days,horizon,limit,offset,q,category,supplier_id,sort,
                       start=start,end=end,stock_status=stock_status)

@router.get('/products/{product_id}',response_model=AnalyticsItem,response_model_exclude_unset=True)
async def detail(product_id: UUID, request: Request, caller: Caller, headers: Headers,
                 days: Annotated[int,Query(ge=7,le=90)]=30,horizon: Annotated[int,Query(ge=1,le=90)]=14,
                 start: date|None=None,end: date|None=None):
    page=await fetch(request,headers,caller,days,horizon,1,0,product_id=product_id,start=start,end=end)
    if not page['items']: raise HTTPException(404,'Produk tidak ditemukan.')
    return page['items'][0]

@router.get('/products/{product_id}/forecast',response_model=AnalyticsItem,response_model_exclude_unset=True)
async def forecast(product_id: UUID, request: Request, caller: Caller, headers: Headers,
                   days: Annotated[int,Query(ge=7,le=90)]=30,horizon: Annotated[int,Query(ge=1,le=90)]=14,
                   start: date|None=None,end: date|None=None):
    return await detail(product_id,request,caller,headers,days,horizon,start,end)


class RecommendationPage(AnalyticsPage):
    total: int
    held_count: int
    scope: Literal['filtered_catalog_bounded']

@router.get('/recommendations',response_model=RecommendationPage,response_model_exclude_unset=True)
async def recommendations(request: Request, caller: Caller, headers: Headers,
    days: Annotated[int,Query(ge=7,le=90)]=30, horizon: Annotated[int,Query(ge=1,le=90)]=14,
    limit: Annotated[int,Query(ge=1,le=50)]=25, offset: Annotated[int,Query(ge=0,le=10000)]=0,
    q: Annotated[str,Query(max_length=200)]='', category: Annotated[str|None,Query(max_length=240)]=None,
    supplier_id: UUID|None=None, stock_status: Literal['habis','rendah','aman']|None=None,
    expiry_risk: Literal['expired','within_30','none']|None=None,
    forecast_eligible: bool|None=None, recommendation_eligible: bool|None=None,
    risk: Literal['critical','high','medium','low','unknown']|None=None,
    quality: Annotated[str|None,Query(max_length=80)]=None,
    sort: Literal['name','stock','risk']='name', start: date|None=None,end: date|None=None):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Rekomendasi hanya untuk Owner atau Admin.')
    # Bounded global scan: never claim a global ranking over a truncated catalog.
    catalog=[]; seen=set(); scan_offset=0; cap=250
    while True:
        page=await fetch(request,headers,caller,days,horizon,50,scan_offset,q,category,supplier_id,'name',start=start,end=end)
        for item in page['items']:
            if item['product_id'] in seen: raise HTTPException(409,'Katalog berubah saat analitik dibaca; coba kembali.')
            seen.add(item['product_id']); catalog.append(item)
        if not page['has_more']: break
        scan_offset+=50
        if scan_offset>=cap: raise HTTPException(422,'Katalog melebihi batas 250 produk; gunakan filter yang lebih sempit.')
    def matches(item):
        stock=item['inventory']['stock']; minimum=item['inventory']['min_stock']
        status=classify_stock(stock,minimum)
        expiry=item['expiry']; near=sum(expiry[k] for k in ('within_7_qty','within_14_qty','within_30_qty'))
        if stock_status and status!=stock_status: return False
        if expiry_risk=='expired' and not expiry['expired_qty']: return False
        if expiry_risk=='within_30' and not near: return False
        if expiry_risk=='none' and (expiry['expired_qty'] or near): return False
        if risk and item['risk']['category']!=risk: return False
        if quality and item['data_quality']!=quality: return False
        if forecast_eligible is not None and item['quality_details']['forecast_eligible']!=forecast_eligible: return False
        if recommendation_eligible is not None and item['quality_details']['recommendation_eligible']!=recommendation_eligible: return False
        return True
    filtered=[item for item in catalog if matches(item)]
    held=sum(item['procurement']['recommended_quantity'] is None for item in filtered)
    actionable=[item for item in filtered if item['procurement']['recommended_quantity'] not in (None,0)]
    if sort=='stock': actionable.sort(key=lambda item:(item['inventory']['stock'],item['product_id']))
    elif sort=='risk': actionable.sort(key=lambda item:(item['risk']['score'] is None,-(item['risk']['score'] or 0),item['product_id']))
    else: actionable.sort(key=lambda item:(item['name'].casefold(),item['product_id']))
    return {'items':actionable[offset:offset+limit],'total':len(actionable),'held_count':held,'scope':'filtered_catalog_bounded',
        'limit':limit,'offset':offset,'has_more':offset+limit<len(actionable),
        'warnings':['Filter dan urutan diterapkan sebelum pagination pada maksimal 250 produk.',
                    'Pembacaan lintas halaman bukan snapshot transaksi tunggal; verifikasi sebelum keputusan pengadaan.',
                    'Produk tanpa dasar rekomendasi dihitung sebagai ditahan, bukan rekomendasi nol.']}


def trusted_coverage_enabled():
    # A server deployment setting only; never sourced from user input.
    return os.getenv('STOCKPILOT_TRUSTED_COVERAGE_ENABLED','').strip().lower() == 'true'

def require_trusted_coverage():
    if not trusted_coverage_enabled():
        raise HTTPException(503,'Trusted coverage belum diaktifkan pada server.')

class CoverageDay(BaseModel):
    model_config=ConfigDict(extra='forbid')
    business_date: date
    status: Literal['unverified','confirmed','invalidated','revoked']
    revision: int = Field(ge=0)
    sales_revision: int = Field(ge=0)

class ReconciliationSale(BaseModel):
    model_config=ConfigDict(extra='forbid')
    id: UUID
    product_id: UUID
    qty: int = Field(gt=0, strict=True)
    sold_on: date
    batch_id: UUID | None
    created_at: datetime

class ReconciliationSnapshot(BaseModel):
    model_config=ConfigDict(extra='forbid')
    business_date: date
    scope: Literal['single_store_all_channels']
    revision: int = Field(ge=0,strict=True)
    sales_revision: int = Field(ge=0,strict=True)
    status: Literal['unverified','confirmed','invalidated','revoked']
    recorded_count: int = Field(ge=0,le=2000,strict=True)
    recorded_quantity: int = Field(ge=0,strict=True)
    sales: list[ReconciliationSale] = Field(max_length=2000)

class CoverageChange(BaseModel):
    model_config=ConfigDict(extra='forbid')
    expected_revision: int = Field(ge=0,le=9223372036854775807,strict=True)
    expected_sales_revision: int = Field(ge=0,le=9223372036854775807,strict=True)
    expected_count: int = Field(ge=0,le=2000,strict=True)
    expected_quantity: int = Field(ge=0,le=9223372036854775807,strict=True)
    acknowledged: StrictBool
    @field_validator('acknowledged')
    @classmethod
    def validate_ack(cls,value):
        if not value: raise ValueError('Acknowledgement required')
        return value
    note: str = Field(min_length=1,max_length=500)

class CoverageHistoryEntry(BaseModel):
    model_config=ConfigDict(extra='forbid')
    revision: int
    event_type: Literal['confirmed','reconfirmed','invalidated','revoked']
    sales_revision: int
    reconciled_count: int | None
    reconciled_quantity: int | None
    actor: UUID | None
    happened_at: datetime
    note: str | None

def valid_coverage_date(day):
    today=datetime.now(timezone(timedelta(hours=7))).date()
    if not today-timedelta(days=365)<=day<today:
        raise HTTPException(422,'Tanggal coverage harus hari Jakarta yang selesai dalam 365 hari.')

@router.get('/coverage/{business_date}',response_model=CoverageDay)
async def coverage_day(business_date: date,request: Request,caller: Caller,headers: Headers):
    valid_coverage_date(business_date)
    rows=await rest(request,headers,'GET','sales_recording_coverage',params={
        'select':'business_date,status,revision,sales_revision','business_date':'eq.'+business_date.isoformat()})
    if not isinstance(rows,list) or len(rows)>1 or any(not isinstance(row,dict) for row in rows): raise HTTPException(502,'Respons coverage tidak valid.')
    if rows and rows[0].get('business_date')!=business_date.isoformat(): raise HTTPException(502,'Tanggal coverage tidak cocok.')
    return rows[0] if rows else {'business_date':business_date,'status':'unverified','revision':0,'sales_revision':0}

@router.get('/coverage/{business_date}/reconciliation',response_model=ReconciliationSnapshot)
async def coverage_reconciliation(business_date: date,request: Request,caller: Caller,headers: Headers):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Rekonsiliasi coverage hanya untuk manager.')
    require_trusted_coverage()
    valid_coverage_date(business_date)
    result=await rest(request,headers,'POST','rpc/sales_coverage_reconciliation',json={'p_day':business_date.isoformat()})
    try:
        view=ReconciliationSnapshot.model_validate(result)
        ids=[row.id for row in view.sales]
        if (view.business_date!=business_date or len(ids)!=view.recorded_count or len(set(ids))!=len(ids)
            or any(row.sold_on!=business_date or row.created_at.tzinfo is None for row in view.sales)
            or sum(row.qty for row in view.sales)!=view.recorded_quantity
            or view.revision<view.sales_revision
            or (view.status=='unverified' and view.revision!=view.sales_revision)
            or (view.status!='unverified' and view.revision<=view.sales_revision)):
            raise ValueError('reconciliation contract')
        return view
    except (ValueError,TypeError,AttributeError):
        raise HTTPException(502,'Respons rekonsiliasi coverage tidak valid.') from None

@router.get('/coverage/{business_date}/history',response_model=list[CoverageHistoryEntry])
async def coverage_history(business_date: date,request: Request,caller: Caller,headers: Headers,
                           limit: Annotated[int,Query(ge=1,le=100)]=100,offset: Annotated[int,Query(ge=0,le=100000)]=0):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Riwayat coverage hanya untuk manager.')
    require_trusted_coverage()
    valid_coverage_date(business_date)
    return await rest(request,headers,'POST','rpc/sales_coverage_history',json={'p_day':business_date.isoformat(),'p_limit':limit,'p_offset':offset})

async def change_coverage(action, business_date, body, request, caller, headers):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Perubahan coverage hanya untuk manager.')
    require_trusted_coverage()
    valid_coverage_date(business_date)
    if not body.note.strip(): raise HTTPException(422,'Catatan rekonsiliasi wajib diisi.')
    result=await request.app.state.client.request('POST','/rest/v1/rpc/sales_coverage_change',headers=headers,json={
        'p_day':business_date.isoformat(),'p_action':action,'p_expected_revision':body.expected_revision,
        'p_expected_sales_revision':body.expected_sales_revision,'p_expected_count':body.expected_count,
        'p_expected_quantity':body.expected_quantity,'p_ack':body.acknowledged,'p_note':body.note.strip()})
    if not result.is_success:
        try: code=result.json().get('code')
        except (ValueError,AttributeError): code=None
        if code in ('40001','55P03'): raise HTTPException(409,'Data penjualan atau coverage berubah; periksa ulang sebelum konfirmasi.')
        if code=='42501' or result.status_code==403: raise HTTPException(403,'Akses coverage ditolak.')
        if code in ('22023','25001'): raise HTTPException(422,'Permintaan coverage tidak valid atau transisi tidak tersedia.')
        raise HTTPException(503 if result.status_code in (503,504) else 502,'Layanan coverage belum tersedia.')
    try: return CoverageDay.model_validate(result.json())
    except (ValueError,TypeError): raise HTTPException(502,'Respons coverage tidak valid.') from None

@router.post('/coverage/{business_date}/confirm',response_model=CoverageDay)
async def coverage_confirm(business_date: date,body: CoverageChange,request: Request,caller: Caller,headers: Headers):
    return await change_coverage('confirm',business_date,body,request,caller,headers)

@router.post('/coverage/{business_date}/revoke',response_model=CoverageDay)
async def coverage_revoke(business_date: date,body: CoverageChange,request: Request,caller: Caller,headers: Headers):
    return await change_coverage('revoke',business_date,body,request,caller,headers)


@router.get('/expiry',response_model=AnalyticsPage,response_model_exclude_unset=True)
async def expiry_page(request: Request,caller: Caller,headers: Headers,
                      days: Annotated[int,Query(ge=7,le=90)]=30,
                      limit: Annotated[int,Query(ge=1,le=50)]=25,offset: Annotated[int,Query(ge=0,le=10000)]=0,
                      start: date|None=None,end: date|None=None):
    page=await fetch(request,headers,caller,days,14,limit,offset,start=start,end=end)
    page['items']=[item for item in page['items'] if any(item['expiry'][key] for key in ('expired_qty','within_7_qty','within_14_qty','within_30_qty'))]
    page['warnings'].append('Filter expiry berlaku pada halaman produk ini, bukan seluruh katalog.')
    return page


class RevenuePeriod(BaseModel):
    model_config=ConfigDict(extra='forbid')
    period: str
    revenue: str
    transactions: int

class RevenueProduct(BaseModel):
    model_config=ConfigDict(extra='forbid')
    product_id: UUID
    revenue: str
    recorded_units: int

class RevenueReport(BaseModel):
    model_config=ConfigDict(extra='forbid')
    start: date
    end: date
    total: str
    recorded_transactions: int
    daily: list[RevenuePeriod]
    weekly: list[RevenuePeriod]
    monthly: list[RevenuePeriod]
    top_products: list[RevenueProduct]
    warnings: list[str]

@router.get('/revenue',response_model=RevenueReport)
async def revenue(request: Request,caller: Caller,headers: Headers,
                  days: Annotated[int,Query(ge=1,le=90)]=30,start: date|None=None,end: date|None=None):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Revenue hanya untuk Owner atau Admin.')
    current_day=datetime.now(JAKARTA).date()
    start,end,_=analytics_period(days,current_day,start,end,completed=start is None and end is None)
    sales=await read_bounded(request,headers,'sales',{'select':'id,product_id,qty,sold_on',
        'and':'(sold_on.gte.'+start.isoformat()+',sold_on.lte.'+end.isoformat()+')','order':'sold_on.asc,id.asc'})
    for row in sales:
        try:
            UUID(str(row['product_id'])); sold=date.fromisoformat(row['sold_on'])
            if not start<=sold<=end or not isinstance(row['qty'],int) or isinstance(row['qty'],bool) or row['qty']<=0: raise ValueError()
        except (KeyError,TypeError,ValueError): raise HTTPException(502,'Data revenue tidak valid.') from None
    enriched=[]
    for index in range(0,len(sales),100):
        enriched.extend(await attach_financials(request,headers,sales[index:index+100],'sales'))
    groupings=[defaultdict(lambda:[Decimal(0),0]) for _ in range(3)]
    products=defaultdict(lambda:[Decimal(0),0]); total=Decimal(0)
    try:
        for row in enriched:
            sold=date.fromisoformat(row['sold_on']); amount=Decimal(str(row['unit_price']))*row['qty']
            total+=amount
            keys=(sold.isoformat(),(sold-timedelta(days=sold.weekday())).isoformat(),sold.strftime('%Y-%m'))
            for group,key in zip(groupings,keys):
                group[key][0]+=amount; group[key][1]+=1
            products[row['product_id']][0]+=amount; products[row['product_id']][1]+=row['qty']
        money=lambda value:str(value.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP))
        periods=[[{'period':key,'revenue':money(value[0]),'transactions':value[1]}
                  for key,value in sorted(group.items())] for group in groupings]
        ranked=sorted(products.items(),key=lambda item:(-item[1][0],item[0]))[:10]
        return {'start':start,'end':end,'total':money(total),'recorded_transactions':len(enriched),
            'daily':periods[0],'weekly':periods[1],'monthly':periods[2],
            'top_products':[{'product_id':key,'revenue':money(value[0]),'recorded_units':value[1]} for key,value in ranked],
            'warnings':['Revenue hanya transaksi tercatat; bukan laba atau COGS.',
                        'Pembacaan beberapa RPC bukan snapshot transaksi tunggal.',
                        *(['Hari Jakarta saat ini masih berjalan.'] if end==current_day else [])]}
    except (ValueError,TypeError,ArithmeticError,KeyError):
        raise HTTPException(502,'Perhitungan revenue tidak valid.') from None


class ProcurementProductSummary(BaseModel):
    model_config=ConfigDict(extra='forbid')
    product_id: UUID
    draft_qty: int
    approved_unordered_qty: int
    ordered_remaining_qty: int
    received_qty: int

class LeadTimeMetric(BaseModel):
    count: int
    average_days: str | None
    median_days: str | None
    reason: Literal['no_valid_samples'] | None


class SupplierLeadTime(BaseModel):
    first: LeadTimeMetric
    complete: LeadTimeMetric
    partially_received_orders: int
    incomplete_timestamps: int


def aware_timestamp(value):
    if not isinstance(value,str): return None
    try:
        timestamp=datetime.fromisoformat(value.replace('Z','+00:00'))
        return timestamp if timestamp.tzinfo is not None else None
    except ValueError:
        return None


def observed_supplier_lead_times(orders, items, receipts, now):
    items_by_order=defaultdict(list)
    for item in items.values(): items_by_order[item['po_id']].append(item)
    receipts_by_order=defaultdict(list)
    for receipt in receipts: receipts_by_order[items[receipt['item_id']]['po_id']].append(receipt)
    grouped=defaultdict(lambda:{'first':[],'complete':[],'partially_received_orders':0,'incomplete_timestamps':0})
    for order in orders:
        group=grouped[order['supplier_id']]
        records=receipts_by_order[order['id']]
        if order['fulfillment']=='partially_received': group['partially_received_orders']+=1
        if not records: continue
        ordered=aware_timestamp(order.get('ordered_at'))
        created=aware_timestamp(order.get('created_at'))
        timestamps=[aware_timestamp(row.get('created_at')) for row in records]
        if ordered is None or (created is not None and ordered < created) or any(
            time is None or time < ordered or time > now for time in timestamps
        ):
            group['incomplete_timestamps']+=1
            continue
        def duration(timestamp):
            delta=timestamp-ordered
            return Decimal(delta.days)+Decimal(delta.seconds*1_000_000+delta.microseconds)/Decimal(86_400_000_000)
        group['first'].append(duration(min(timestamps)))
        order_items=items_by_order[order['id']]
        received=defaultdict(int)
        for row in records: received[row['item_id']]+=row['qty']
        if order['fulfillment']=='received' and order_items and all(
            received[item['id']]==item['qty'] for item in order_items
        ):
            group['complete'].append(duration(max(timestamps)))

    def metric(values):
        def rounded(value): return str(value.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP))
        return {'count':len(values), 'average_days':rounded(sum(values)/len(values)) if values else None,
                'median_days':rounded(median(values)) if values else None,
                'reason':None if values else 'no_valid_samples'}
    return {supplier:{**group, 'first':metric(group['first']), 'complete':metric(group['complete'])}
            for supplier,group in grouped.items()}


class SupplierOrderSummary(BaseModel):
    model_config=ConfigDict(extra='forbid')
    supplier_id: UUID | None
    orders: int
    observed_lead_time: SupplierLeadTime

class ProcurementReport(BaseModel):
    model_config=ConfigDict(extra='forbid')
    created_from: date
    created_through: date
    orders: int
    statuses: dict[str,int]
    outstanding_approved_value: str
    products: list[ProcurementProductSummary]
    suppliers: list[SupplierOrderSummary]
    warnings: list[str]

@router.get('/procurement',response_model=ProcurementReport)
async def procurement_report(request: Request,caller: Caller,headers: Headers,
                             days: Annotated[int,Query(ge=1,le=90)]=30,start: date|None=None,end: date|None=None,
                             supplier_id: UUID|None=None):
    if caller.role not in ('owner','admin'): raise HTTPException(403,'Analitik pengadaan hanya untuk Owner atau Admin.')
    now=datetime.now(JAKARTA)
    start,end,_=analytics_period(days,now.date(),start,end,completed=False)
    begin=start.isoformat()+'T00:00:00+07:00'; finish=(end+timedelta(days=1)).isoformat()+'T00:00:00+07:00'
    orders=await read_bounded(request,headers,'purchase_orders',{'select':'id,supplier_id,status,fulfillment,created_at,ordered_at,receiving_cancelled_at',
        'and':'(created_at.gte.'+begin+',created_at.lt.'+finish+')','order':'id.asc',
        **({'supplier_id':'eq.'+str(supplier_id)} if supplier_id else {})},cap=200)
    order_by_id={row['id']:row for row in orders}; items=[]
    for row in orders:
        try:
            if row['supplier_id'] is not None: UUID(str(row['supplier_id']))
            if row['status'] not in ('draft','approved','rejected') or row['fulfillment'] not in ('pending_order','ordered','partially_received','received') or (row['status']!='approved' and row['fulfillment']!='pending_order'): raise ValueError()
        except (KeyError,TypeError,ValueError): raise HTTPException(502,'Status PO analytics tidak valid.') from None
    for index in range(0,len(orders),100):
        part=orders[index:index+100]
        items.extend(await read_bounded(request,headers,'purchase_order_items',{'select':'id,po_id,product_id,qty,unit_cost',
            'po_id':'in.('+','.join(row['id'] for row in part)+')','order':'id.asc'},cap=1000-len(items)))
    item_by_id={}
    for row in items:
        try:
            UUID(str(row['product_id'])); price=Decimal(str(row['unit_cost']))
            if row['id'] in item_by_id or row['po_id'] not in order_by_id or not isinstance(row['qty'],int) or isinstance(row['qty'],bool) or row['qty']<=0 or not price.is_finite() or price<0: raise ValueError()
            item_by_id[row['id']]=row
        except (KeyError,TypeError,ValueError,ArithmeticError): raise HTTPException(502,'Item PO analytics tidak valid.') from None
    receipts=[]
    for index in range(0,len(items),100):
        part=items[index:index+100]
        receipts.extend(await read_bounded(request,headers,'po_receipts',{'select':'id,item_id,qty,created_at',
            'item_id':'in.('+','.join(row['id'] for row in part)+')','order':'id.asc'},cap=2000-len(receipts)))
    received=defaultdict(int); receipt_ids=set()
    for row in receipts:
        if row['id'] in receipt_ids or row.get('item_id') not in item_by_id or not isinstance(row.get('qty'),int) or isinstance(row['qty'],bool) or row['qty']<=0:
            raise HTTPException(502,'Penerimaan analytics tidak valid.')
        receipt_ids.add(row['id']); received[row['item_id']]+=row['qty']
    statuses=defaultdict(int); suppliers=defaultdict(int); grouped=defaultdict(lambda:[0,0,0,0]); value=Decimal(0)
    for order in orders:
        state='approved_cancelled' if order.get('receiving_cancelled_at') else order['status'] if order['status']!='approved' else 'approved_'+order['fulfillment']
        statuses[state]+=1; suppliers[order['supplier_id']]+=1
    for item in items:
        order=order_by_id[item['po_id']]; done=received[item['id']]; left=item['qty']-done
        if left<0 or (done and (order['status']!='approved' or order['fulfillment']=='pending_order')) or (order['fulfillment']=='received' and left!=0):
            raise HTTPException(502,'Status dan jumlah penerimaan PO tidak konsisten.')
        totals=grouped[item['product_id']]; totals[3]+=done
        if order['status']=='draft': totals[0]+=left
        elif order['status']=='approved' and not order.get('receiving_cancelled_at'):
            if order['fulfillment']=='pending_order': totals[1]+=left
            elif order['fulfillment'] in ('ordered','partially_received'): totals[2]+=left
            if order['fulfillment']!='received': value+=Decimal(str(item['unit_cost']))*left
    lead_times=observed_supplier_lead_times(orders,item_by_id,receipts,now)
    return {'created_from':start,'created_through':end,'orders':len(orders),'statuses':dict(statuses),
        'outstanding_approved_value':str(value.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP)),
        'products':[{'product_id':pid,'draft_qty':v[0],'approved_unordered_qty':v[1],
                     'ordered_remaining_qty':v[2],'received_qty':v[3]} for pid,v in sorted(grouped.items())],
        'suppliers':[{'supplier_id':sid,'orders':count,'observed_lead_time':lead_times[sid]} for sid,count in sorted(suppliers.items(),key=lambda item:str(item[0]))],
        'warnings':['Hanya PO yang dibuat pada periode ini; bukan seluruh PO outstanding.',
                    'Perhitungan dari beberapa permintaan bukan snapshot transaksi tunggal.',
                    'Lead time dihitung sejak PO ditandai dipesan hingga penerimaan dicatat. Status dan penerimaan adalah kondisi saat dibaca, bukan snapshot historis atau ETA.']}


class DashboardOverview(DashboardSummary):
    procurement_attention: int | None = None


@router.get('/dashboard',response_model=DashboardOverview,response_model_exclude_unset=True)
async def analytics_dashboard(request: Request,caller: Caller,headers: Headers,
                              days: Annotated[int,Query(ge=1,le=90)]=7):
    # Preserve the database aggregation used by the operational dashboard and its older callers.
    overview=await operational_summary(request,caller,headers,days)
    if caller.role in ('owner','admin'):
        try:
            _,count=await counted_page(request,headers,'purchase_orders',{
                'select':'id','status':'eq.approved','fulfillment':'in.(pending_order,ordered,partially_received)',
                'order':'id.asc','limit':1,'offset':0})
        except HTTPException:
            count=None
        overview['procurement_attention']=count
    return overview


class ProductSummary(BaseModel):
    model_config=ConfigDict(extra='forbid')
    scope: Literal['bounded_catalog']
    sku: int
    out_of_stock: int
    low_stock: int
    products_with_expired_batches: int
    products_with_expiry_within_30: int
    verified_history: int
    unverified_history: int
    inventory_value_current_cost: str | None = None
    warnings: list[str]

@router.get('/summary',response_model=ProductSummary,response_model_exclude_unset=True)
async def analytics_summary(request: Request,caller: Caller,headers: Headers,
                            days: Annotated[int,Query(ge=7,le=90)]=30):
    catalog=[]; seen=set(); scan_offset=0
    while True:
        page=await fetch(request,headers,caller,days,14,50,scan_offset)
        for item in page['items']:
            if item['product_id'] in seen: raise HTTPException(409,'Katalog berubah saat analitik dibaca; coba kembali.')
            seen.add(item['product_id']); catalog.append(item)
        if not page['has_more']: break
        scan_offset+=50
        if scan_offset>=250: raise HTTPException(422,'Katalog melebihi batas 250 produk untuk ringkasan.')
    verified=sum(item['quality_details']['recording_coverage']=='verified_history' for item in catalog)
    result={'scope':'bounded_catalog','sku':len(catalog),
        'out_of_stock':sum(classify_stock(item['inventory']['stock'],item['inventory']['min_stock'])=='habis' for item in catalog),
        'low_stock':sum(classify_stock(item['inventory']['stock'],item['inventory']['min_stock'])=='rendah' for item in catalog),
        'products_with_expired_batches':sum(item['expiry']['expired_qty']>0 for item in catalog),
        'products_with_expiry_within_30':sum(any(item['expiry'][key]>0 for key in ('within_7_qty','within_14_qty','within_30_qty')) for item in catalog),
        'verified_history':verified,'unverified_history':len(catalog)-verified,
        'warnings':['Maksimal 250 produk; pembacaan lintas halaman bukan snapshot tunggal.',
                    'Jumlah risiko adalah jumlah produk; kuantitas dengan satuan berbeda tidak dijumlahkan.']}
    if caller.role in ('owner','admin'):
        value=sum((Decimal(item['procurement']['inventory_value']) for item in catalog),Decimal(0))
        result['inventory_value_current_cost']=str(value.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP))
    return result


class ReportDataPage(BaseModel):
    model_config=ConfigDict(extra='forbid')
    resource: Literal['products','sales','stock-movements','suppliers']
    items: list[dict]
    total: int
    offset: int
    limit: int
    warnings: list[str]

@router.get('/report-data/{resource}',response_model=ReportDataPage)
async def report_data(resource: Literal['products','sales','stock-movements','suppliers'],
    request: Request,caller: Caller,headers: Headers,
    limit: Annotated[int,Query(ge=1,le=100)]=100,offset: Annotated[int,Query(ge=0,le=2000)]=0,
    start: date|None=None,end: date|None=None,financial: bool=True):
    if start and end and start>end: raise HTTPException(422,'Rentang tanggal terbalik.')
    current_day=datetime.now(JAKARTA).date()
    if any(day is not None and day>current_day for day in (start,end)):
        raise HTTPException(422,'Tanggal laporan tidak boleh melewati hari Jakarta saat ini.')
    choices={
      'products':('inventory_products_operational','id,sku,name,category,unit,supplier_id,min_stock,stock,qr_code,created_at,stock_status','name.asc,id.asc'),
      'sales':('sales','id,product_id,batch_id,qty,sold_on,created_by,created_at','sold_on.desc,id.desc'),
      'stock-movements':('stock_movements','id,product_id,batch_id,type,qty,reason,created_by,created_at','created_at.desc,id.desc'),
      'suppliers':('suppliers','id,name,contact,lead_time_days,moq,created_at','name.asc,id.asc')}
    table,projection,order=choices[resource]
    params={'select':projection,'order':order,'limit':limit,'offset':offset}
    if resource in ('sales','stock-movements'):
        add_dates(params,'sold_on' if resource=='sales' else 'created_at',start,end,resource=='stock-movements')
    rows,total=await counted_page(request,headers,table,params)
    if total>2000: raise HTTPException(422,'Laporan melebihi 2000 baris; persempit periode.')
    if len(rows)!=min(limit,max(0,total-offset)):
        raise HTTPException(502,'Halaman laporan tidak lengkap.')
    allowed=set(projection.split(',')); clean=[]; seen=set()
    for row in rows:
        try: identity=str(UUID(str(row['id'])))
        except (KeyError,ValueError,TypeError): raise HTTPException(502,'Identitas laporan tidak valid.') from None
        if identity in seen: raise HTTPException(502,'Data laporan duplikat.')
        seen.add(identity); clean.append({key:row[key] for key in allowed if key in row})
    if financial and caller.role in ('owner','admin') and resource in ('products','sales') and clean:
        clean=await attach_financials(request,headers,clean,resource)
    return {'resource':resource,'items':clean,'total':total,'limit':limit,'offset':offset,
            'warnings':['Pembacaan lintas halaman bukan snapshot transaksi tunggal.']}
