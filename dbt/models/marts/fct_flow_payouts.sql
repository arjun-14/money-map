-- The payouts made in each month. The amount is the payout's own balance transaction, so it is exactly
-- what left the Stripe balance, whether the payout was automatic or manual.
select
    l.session,
    l.month,
    l.currency,
    l.source_id as payout_id,
    sum(l.amount) as amount,
    p.arrival_date,
    p.status
from {{ ref('fct_flow_transactions') }} l
join {{ ref('stg_payouts') }} p on p.payout_id = l.source_id
where l.step = 'payouts'
group by l.session, l.month, l.currency, l.source_id, p.arrival_date, p.status
