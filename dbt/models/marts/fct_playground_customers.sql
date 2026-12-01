-- One row per customer of the latest run: what their plan cost and what Stripe really charged them.
-- The pricing playground reruns these charges at other prices. Fees and net are the invoices' own
-- balance transactions, never computed. Only paid invoices count as charges.
select
    s.session,
    s.customer_id,
    coalesce(s.customer_name, s.customer_id) as name,
    s.interval,
    s.amount as price,
    s.currency,
    count(case when i.amount_paid > 0 then 1 end) as charges,
    coalesce(sum(i.amount_paid), 0) as charged,
    coalesce(sum(i.fee), 0) as fees,
    coalesce(sum(i.net), 0) as net
from {{ ref('stg_subscriptions') }} s
left join {{ ref('stg_invoices') }} i on i.customer_id = s.customer_id
group by s.session, s.customer_id, s.customer_name, s.interval, s.amount, s.currency
