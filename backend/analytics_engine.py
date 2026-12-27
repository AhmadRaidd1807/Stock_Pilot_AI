"""Deterministic per-product estimates. Inputs contain no HTTP or database code."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, ROUND_CEILING, ROUND_HALF_UP
from statistics import pstdev
from enum import Enum
if __package__:
    from .analytics_policy import DEFAULT_POLICY
    from .analytics_forecast import rolling_backtest, compare_baselines
else:
    from analytics_policy import DEFAULT_POLICY
    from analytics_forecast import rolling_backtest, compare_baselines

class CoverageStatus(str, Enum):
    UNVERIFIED = 'coverage_unverified'
    VERIFIED = 'verified_history'

class EligibilityReason(str, Enum):
    UNVERIFIED = 'coverage_unverified'
    NEW_PRODUCT = 'new_product'
    INSUFFICIENT = 'insufficient_history'
    INSUFFICIENT_SALES = 'insufficient_sales_days'
    MISSING_SUPPLIER = 'missing_supplier'
    CENSORED = 'stockout_history_unknown'
    ELIGIBLE = 'eligible'



def stock_status(stock: int, minimum: int) -> str:
    if stock == 0: return 'habis'
    return 'rendah' if stock <= minimum else 'aman'


def expiry_status(days_left: int, threshold: int) -> str:
    if days_left < 0: return 'expired'
    return 'expiring' if days_left <= threshold else 'safe'


def calculate(product, sales, supplier, incoming, today, days, horizon, review_days=DEFAULT_POLICY.review_days, buffer_days=DEFAULT_POLICY.buffer_days, coverage_verified=False, reference_date=None, min_completed_days=DEFAULT_POLICY.min_completed_days, min_sales_days=DEFAULT_POLICY.min_sales_days):
    start = today - timedelta(days=days - 1)
    daily = [0] * days
    for sale in sales:
        sold = date.fromisoformat(sale['sold_on'])
        if not start <= sold <= today or not isinstance(sale['qty'], int) or isinstance(sale['qty'], bool) or sale['qty'] <= 0:
            raise ValueError('Invalid sale date or quantity')
        daily[(sold-start).days] += sale['qty']
    total = sum(daily)
    created = datetime.fromisoformat(product['created_at'].replace('Z','+00:00')).astimezone(timezone(timedelta(hours=7))).date()
    reference_date = reference_date or today
    effective_start = max(start, created + timedelta(days=1))
    observed_days = max(0, (today-effective_start).days+1)
    quality = 'new_product' if created >= start else ('verified_zero_recorded_sales' if total == 0 else 'valid_history') if coverage_verified else 'coverage_unverified'
    warnings = ['Stok habis dapat menyebabkan penjualan lebih rendah daripada permintaan aktual.']
    if not coverage_verified: warnings.append('Kelengkapan histori tidak dapat diverifikasi; hari tanpa catatan belum tentu nol penjualan.')
    if created >= start: warnings.append('Hari pembuatan produk tidak dihitung sebagai hari pengamatan lengkap.')
    effective_series=daily[max(0,(effective_start-start).days):] if observed_days else []
    effective_total=sum(effective_series)
    effective_sales_days=sum(value>0 for value in effective_series)
    eligible_history = coverage_verified and observed_days >= min_completed_days
    enough_sales = effective_sales_days >= min_sales_days
    forecast_eligible = eligible_history and (enough_sales or effective_total == 0)
    estimated_daily = Decimal(effective_total)/Decimal(observed_days) if forecast_eligible else None
    stock=product['stock']; minimum=product['min_stock']
    if any(not isinstance(value,int) or isinstance(value,bool) or value<0 for value in (stock,minimum)):
        raise ValueError('Invalid inventory quantities')
    if supplier is not None and any(not isinstance(supplier.get(field),int) or isinstance(supplier[field],bool) or supplier[field]<minimum_value for field,minimum_value in (('lead_time_days',0),('moq',1))):
        raise ValueError('Invalid supplier policy')
    lead = int(supplier['lead_time_days']) if supplier and supplier.get('lead_time_days') is not None else None
    moq = int(supplier['moq']) if supplier and supplier.get('moq') is not None else None
    remaining = incoming.get('remaining', 0) if incoming is not None else None
    proposed = incoming.get('proposed', 0) if incoming is not None else None
    awaiting = incoming.get('awaiting_order', 0) if incoming is not None else None
    status = stock_status(stock, minimum)
    cover = Decimal(stock) / estimated_daily if estimated_daily else None
    safety = estimated_daily * buffer_days if estimated_daily is not None else None
    reorder = estimated_daily * lead + safety if estimated_daily is not None and lead is not None else None
    position = stock + remaining if remaining is not None else None
    target = estimated_daily * (lead + review_days) + safety if reorder is not None else None
    # No ETA exists: outstanding goods are never treated as stock already available.
    trigger = stock <= reorder if position is not None and reorder is not None else None
    raw = max(0, int((target - position).to_integral_value(rounding=ROUND_CEILING))) if trigger and target is not None else (0 if trigger is False else None)
    recommended = max(raw, moq) if raw and moq is not None else (0 if raw == 0 else None)
    if incoming is not None and remaining:
        raw = recommended = None
        warnings.append('ETA incoming tidak tersedia; kuantitas pengadaan ditahan sampai pesanan diperiksa.')
    if coverage_verified and not effective_total:
        recommended = raw = trigger = None
        warnings.append('Nol penjualan tercatat tidak membuktikan tidak ada demand; rekomendasi pengadaan ditahan.')
    if supplier is None: warnings.append('Supplier atau lead time tidak tersedia.')
    if not total and not coverage_verified: warnings.append('Tidak ada catatan penjualan pada periode; demand tidak dapat dipastikan nol.')
    if quality == 'new_product': warnings.append('Periode sejak produk dibuat belum lengkap.')
    pre_creation_sales = any(date.fromisoformat(sale['sold_on']) < created for sale in sales)
    if pre_creation_sales:
        warnings.append('Ada tanggal penjualan sebelum tanggal pembuatan produk; periksa transaksi backdated.')
        forecast_eligible = False
        estimated_daily = None
        cover = safety = reorder = target = trigger = raw = recommended = None
    reason = (EligibilityReason.UNVERIFIED.value if not coverage_verified else
              EligibilityReason.INSUFFICIENT.value if observed_days < min_completed_days else
              EligibilityReason.INSUFFICIENT_SALES.value if effective_total and not enough_sales else
              EligibilityReason.ELIGIBLE.value)
    if not forecast_eligible and reason == EligibilityReason.ELIGIBLE.value:
        reason = 'sales_before_product_creation'
    active_days = sum(x > 0 for x in daily)
    flags=['stockout_history_unknown']
    if not coverage_verified: flags.append('coverage_unverified')
    if quality == 'new_product': flags.append('new_product')
    if observed_days < min_completed_days: flags.append('insufficient_history')
    if total: flags.append('observed_history')
    if coverage_verified and observed_days and not effective_total and not pre_creation_sales: flags.append('verified_zero_sales')
    if pre_creation_sales: flags.append('sales_before_product_creation')
    observed_series=daily[max(0,(effective_start-start).days):] if observed_days else []
    observed_total=sum(observed_series)
    observed_sales_days=sum(value>0 for value in observed_series)
    half=observed_days//2
    if observed_days >= min_completed_days and observed_sales_days >= min_sales_days and half and not pre_creation_sales:
        early=sum(observed_series[:half]) * (observed_days-half)
        late=sum(observed_series[half:]) * half
        observed_trend='up' if late>early else 'down' if late<early else 'flat'
    else:
        observed_trend='unknown'
    first = min((date.fromisoformat(s['sold_on']) for s in sales), default=None)
    last = max((date.fromisoformat(s['sold_on']) for s in sales), default=None)
    stockout = reference_date + timedelta(days=int(cover.to_integral_value(rounding=ROUND_CEILING))) if cover is not None else None
    score = None if cover is None or lead is None else (100 if cover <= lead else 70 if cover <= lead + review_days else 35 if stock <= minimum else 10)
    category = 'unknown' if score is None else 'critical' if score >= 90 else 'high' if score >= 60 else 'medium' if score >= 30 else 'low'
    q = lambda x: str(x.quantize(Decimal('0.01'), rounding=ROUND_HALF_UP)) if x is not None else None
    return {
      'product_id': product['id'], 'sku': product['sku'], 'name': product['name'], 'unit': product['unit'],
      'category': product.get('category'), 'supplier_id': product.get('supplier_id'),
      'period_start': start.isoformat(), 'period_end': today.isoformat(), 'as_of': today.isoformat(),
      'data_quality': quality, 'coverage_days': observed_days if coverage_verified else None, 'method': 'historical_mean' if forecast_eligible else 'no_eligible_forecast',
      'assumptions': ['Perhitungan mean hanya tersedia jika cakupan histori terverifikasi.', f'Safety stock fallback = mean x {buffer_days} hari dan review {review_days} hari, bukan service level statistik.'],
      'warnings': warnings, 'reason_codes': [quality, reason, 'stockout_may_censor_demand'], 'quality_flags': flags,
      'quality_details': {'product_creation_date':created.isoformat(), 'product_age_days':max(0,(reference_date-created).days),
        'observed_period_start':effective_start.isoformat() if observed_days else None, 'observed_days':observed_days,
        'recording_coverage':CoverageStatus.VERIFIED.value if coverage_verified else CoverageStatus.UNVERIFIED.value,
        'forecast_eligible':forecast_eligible, 'forecast_reason':reason,
        'recommendation_eligible':bool(forecast_eligible and effective_total>0 and lead is not None and moq is not None and incoming is not None and not remaining),
        'recommendation_reason':reason if not forecast_eligible else ('stock_availability_unknown' if not effective_total else 'missing_supplier' if lead is None or moq is None else 'manager_context_required' if incoming is None else 'incoming_eta_unknown' if remaining else 'eligible'),
        'historical_stock_availability':'unknown', 'verified_zero_sales':bool(coverage_verified and observed_days and effective_total == 0 and not pre_creation_sales), 'partial_current_day_included':False},
      'demand': {'recorded_total': total, 'observed_daily_estimate': q(estimated_daily), 'observed_weekly_estimate': q(estimated_daily*7 if estimated_daily is not None else None),
                 'variability_observed': q(Decimal(str(pstdev(effective_series))) if estimated_daily is not None else None),
                 'transaction_count': len(sales) if all('id' in sale for sale in sales) else None,
                 'daily_recorded': [{'day':(start+timedelta(days=i)).isoformat(),'qty':value} for i,value in enumerate(daily)],
                 'sales_days': active_days, 'recorded_non_sales_days': sum(x == 0 for x in daily[max(0,(effective_start-start).days):]) if observed_days else 0,
                 'first_recorded_sale_in_window': first.isoformat() if first else None,
                 'last_recorded_sale_in_window': last.isoformat() if last else None,
                 'last_recorded_sale_all_history': None, 'last_sale_all_history_status':'not_found_in_bounded_scan',
                 'observed_total_in_effective_window':observed_total, 'observed_selling_days':observed_sales_days,
                 'observed_per_calendar_day':q(Decimal(observed_total)/observed_days) if observed_days and not pre_creation_sales else None,
                 'observed_per_sales_day':q(Decimal(observed_total)/observed_sales_days) if observed_sales_days else None,
                 'days_since_last_recorded_sale': None,
                 'days_since_last_sale_in_window': (reference_date-last).days if last else None,
                 'observed_trend':observed_trend,
                 'trend': observed_trend if forecast_eligible else 'unknown'},
      'inventory': {'stock':stock, 'min_stock':minimum, 'days_of_cover':q(cover), 'stockout_date_current_stock_only':stockout.isoformat() if stockout else None, 'stockout_before_lead_time':(cover <= lead) if cover is not None and lead is not None else None, 'incoming_aware_stockout_date':None},
      'forecast': {'horizon_days':horizon, 'daily':q(estimated_daily), 'total':q(estimated_daily*horizon if estimated_daily is not None else None), 'forecast_7':q(estimated_daily*7 if estimated_daily is not None else None), 'forecast_14':q(estimated_daily*14 if estimated_daily is not None else None), 'forecast_30':q(estimated_daily*30 if estimated_daily is not None else None), 'backtest':rolling_backtest(effective_series,forecast_eligible), 'baseline_comparison':compare_baselines(effective_series,forecast_eligible), 'method':'historical_mean' if estimated_daily is not None else None, 'confidence':'unverified'},
      'risk': {'out_of_stock':status == 'habis', 'at_or_below_minimum':status != 'aman', 'supplier_missing':supplier is None, 'score':score,'category':category,'explanation':'Perbandingan stok dan lead time berdasarkan histori tercatat; bukan probabilitas.' if score is not None else 'Data demand atau lead time tidak cukup.'},
      **({'procurement': {'ordered_remaining':remaining, 'draft_proposed':proposed, 'approved_unordered':awaiting,
        'eta':None, 'inventory_position':position, 'lead_time_days':lead, 'moq':moq,
        'safety_stock':q(safety), 'reorder_point':q(reorder), 'target_stock':q(target), 'trigger':trigger,
        'raw_quantity':raw, 'recommended_quantity':recommended, 'cost_basis':'current_buy_price_estimate',
        'estimated_cost':q(Decimal(str(product['buy_price']))*recommended) if recommended is not None else None,
        'inventory_value':q(Decimal(str(product['buy_price']))*stock)}} if incoming is not None else {})
    }
