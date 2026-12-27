"""Pure chronological recorded-sales baseline and backtest; never infers coverage."""
from decimal import Decimal, ROUND_HALF_UP


def _format(value):
    return str(value.quantize(Decimal('0.01'),rounding=ROUND_HALF_UP)) if value is not None else None


def forecast_mean(values):
    if not values: return None
    return sum((Decimal(x) for x in values),Decimal(0))/Decimal(len(values))


def rolling_backtest(values, verified, min_train=14):
    if not verified or len(values)<min_train+3:
        return {'status':'insufficient_data','method':None,'samples':0,'mae':None,'rmse':None,'wape':None,'bias':None}
    actual=[]; predicted=[]
    for i in range(min_train,len(values)):
        actual.append(Decimal(values[i])); predicted.append(forecast_mean(values[:i]))
    errors=[p-a for p,a in zip(predicted,actual)]
    n=Decimal(len(errors)); abs_total=sum((abs(x) for x in errors),Decimal(0)); actual_total=sum(actual,Decimal(0))
    mse=sum((x*x for x in errors),Decimal(0))/n
    return {'status':'evaluated','method':'rolling_historical_mean','samples':len(errors),
            'mae':_format(abs_total/n),'rmse':_format(mse.sqrt()),
            'wape':_format(abs_total/actual_total*100) if actual_total else None,'bias':_format(sum(errors,Decimal(0))/n)}



def forecast_moving(values, window=7):
    if not values: return None
    if not isinstance(window,int) or isinstance(window,bool) or window < 1: raise ValueError('Invalid window')
    return forecast_mean(values[-window:])


def forecast_weighted(values, window=7):
    if not values: return None
    if not isinstance(window,int) or isinstance(window,bool) or window < 1: raise ValueError('Invalid window')
    recent=values[-window:]
    return sum((Decimal(value)*weight for weight,value in enumerate(recent,1)),Decimal(0))/Decimal(len(recent)*(len(recent)+1)//2)


def compare_baselines(values, verified, min_train=14):
    """Compare one-step baselines on identical chronological folds; do not select a production model."""
    if not verified or len(values)<min_train+3: return []
    results=[]
    for name,method in (('historical_mean',forecast_mean),('moving_average_7',forecast_moving),('weighted_moving_average_7',forecast_weighted)):
        actual=[Decimal(x) for x in values[min_train:]]
        predicted=[method(values[:i]) for i in range(min_train,len(values))]
        errors=[p-a for p,a in zip(predicted,actual)]
        count=Decimal(len(errors)); absolute=sum((abs(x) for x in errors),Decimal(0)); total=sum(actual,Decimal(0))
        results.append({'status':'evaluated','method':name,'samples':len(errors),'mae':_format(absolute/count),
            'rmse':_format((sum((x*x for x in errors),Decimal(0))/count).sqrt()),
            'wape':_format(absolute/total*100) if total else None,'bias':_format(sum(errors,Decimal(0))/count)})
    return results
