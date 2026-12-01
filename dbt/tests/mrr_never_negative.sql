-- No month may have a negative MRR, or a negative part of it.
select month, starting_mrr, new_mrr, cancelled_mrr, mrr
from {{ ref('fct_metrics_monthly') }}
where mrr < 0 or starting_mrr < 0 or new_mrr < 0 or cancelled_mrr < 0
