-- One row per subscription of the latest time machine run. Times are on the sandbox clock.
-- `monthly_amount` is what the plan is worth per month: a yearly price divided by 12, rounded to a cent.
select
    coalesce(session, '') as session,
    subscription_id,
    customer_id,
    customer_name,
    status,
    interval,
    amount,
    currency,
    case interval
        when 'year' then cast(round(amount / 12.0) as bigint)
        else amount
    end as monthly_amount,
    started_at,
    canceled_at,
    clock_time
from {{ source('stripe_raw', 'raw_subscriptions') }}
