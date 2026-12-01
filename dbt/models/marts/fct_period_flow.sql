-- One row per month and currency: where the money went. Everything here is summed from
-- fct_flow_transactions, so the screen and the drill-down cannot disagree.
select
    session,
    month,
    currency,
    sum(case when step = 'charges' then amount else 0 end) as charged,
    sum(case when step = 'fees' then amount else 0 end) as fees,
    sum(case when step = 'refunds' then amount else 0 end) as refunds,
    sum(case when step = 'disputes' then amount else 0 end) as disputes,
    sum(case when step in ('charges', 'fees', 'refunds', 'disputes') then amount else 0 end) as net,
    sum(case when step = 'payouts' then amount else 0 end) as paid_out,
    sum(case when step in ('charges', 'fees', 'refunds', 'disputes') then amount else 0 end)
        - sum(case when step = 'payouts' then amount else 0 end) as on_the_way,
    count(case when step = 'charges' then 1 end) as charge_count,
    count(case when step = 'fees' then 1 end) as fee_count,
    count(case when step = 'refunds' then 1 end) as refund_count,
    count(case when step = 'disputes' then 1 end) as dispute_count,
    count(case when step = 'payouts' then 1 end) as payout_count
from {{ ref('fct_flow_transactions') }}
group by session, month, currency
