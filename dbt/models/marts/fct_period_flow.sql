-- One row per month and currency: where the money went. Everything here is summed from
-- fct_flow_transactions, so the screen and the drill-down cannot disagree.
select
    session,
    month,
    currency,
    sum(case when step = 'charges' then amount else 0 end) as charged,
    sum(case when step = 'fees' then amount else 0 end) as fees,
    sum(amount) as net,
    count(case when step = 'charges' then 1 end) as charge_count,
    count(case when step = 'fees' then 1 end) as fee_count
from {{ ref('fct_flow_transactions') }}
group by session, month, currency
