-- The four steps (charges, fees, refunds, disputes) must equal the sum of the balance transactions' net,
-- to the cent, per month. Payout rows move money out of the balance, so they are left out of both sides.
with from_flow as (
    select session, month, currency, net from {{ ref('fct_period_flow') }}
),
from_stripe as (
    select session, month, currency, sum(net) as net
    from {{ ref('stg_balance_transactions') }}
    where category <> 'payout'
    group by session, month, currency
)
select coalesce(f.session, s.session) as session, coalesce(f.month, s.month) as month, f.net as flow_net, s.net as stripe_net
from from_flow f
full join from_stripe s using (session, month, currency)
where coalesce(f.net, 0) <> coalesce(s.net, 0)
