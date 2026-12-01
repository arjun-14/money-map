-- The payouts that carried a month's money, with the part of each payout that belongs to that month.
select
    l.month,
    l.currency,
    l.payout_id,
    sum(l.amount) as amount,
    p.arrival_date,
    p.status
from {{ ref('fct_flow_transactions') }} l
join {{ ref('stg_payouts') }} p using (payout_id)
where l.step = 'payouts'
group by l.month, l.currency, l.payout_id, p.arrival_date, p.status
