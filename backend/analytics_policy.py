"""Conservative defaults; configurable by a future trusted policy store."""
from dataclasses import dataclass

@dataclass(frozen=True)
class AnalyticsPolicy:
    review_days: int = 7
    buffer_days: int = 2
    max_related_rows: int = 2000
    related_page_size: int = 200
    min_completed_days: int = 14
    min_sales_days: int = 3
    provisional_forecast_enabled: bool = False

    def __post_init__(self):
        for field, low, high in (('review_days',1,90),('buffer_days',0,365),
                                 ('max_related_rows',1,100000),('related_page_size',1,1000),
                                 ('min_completed_days',1,90),('min_sales_days',1,90)):
            value=getattr(self,field)
            if not isinstance(value,int) or isinstance(value,bool) or not low<=value<=high:
                raise ValueError(f'Invalid analytics policy: {field}')
        if self.related_page_size>self.max_related_rows:
            raise ValueError('Page size exceeds row cap')
        if self.provisional_forecast_enabled is not False:
            raise ValueError('Provisional forecasting is not implemented')

DEFAULT_POLICY = AnalyticsPolicy()
