-- Where a month's MRR came from: what it started with, plus new, minus cancelled, is what it ended with.
select month, starting_mrr, new_mrr, cancelled_mrr, mrr
from {{ ref('fct_metrics_monthly') }}
where starting_mrr + new_mrr - cancelled_mrr <> mrr
