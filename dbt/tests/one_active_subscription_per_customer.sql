-- A customer pays for one SafePlate plan at a time, so two live subscriptions would be billed twice.
select customer_id, count(*) as live_subscriptions
from {{ ref('stg_subscriptions') }}
where status in ('active', 'trialing', 'past_due', 'unpaid')
group by customer_id
having count(*) > 1
