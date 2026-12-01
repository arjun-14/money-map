-- One row per subscription per month of the run, on the sandbox clock: was it live at the start and at
-- the end of the month, and did it begin or end inside it? Every metric is summed from these flags,
-- so the cards and the "where MRR came from" bridge cannot disagree.
-- A subscription counts as live until the moment it is cancelled, including while a payment is being retried.
with s as (select * from {{ ref('stg_subscriptions') }}),

-- Each app (session) has its own run, so its months run from its own first signup to its own clock.
bounds as (
    select
        session,
        date_trunc('month', make_timestamp(min(started_at) * 1000000)) as first_month,
        date_trunc('month', make_timestamp(max(clock_time) * 1000000)) as last_month
    from s
    group by session
),

spine as (
    select
        session,
        unnest(generate_series(first_month, last_month, interval 1 month)) as month_start
    from bounds
),

windows as (
    select
        session,
        strftime(month_start, '%Y-%m') as month,
        cast(epoch(month_start) as bigint) as starts,
        cast(epoch(month_start + interval 1 month) as bigint) as ends
    from spine
)

select
    s.session,
    s.subscription_id,
    s.customer_id,
    s.currency,
    w.month,
    s.monthly_amount,
    (s.started_at < w.starts and (s.canceled_at is null or s.canceled_at >= w.starts)) as live_at_start,
    (s.started_at < w.ends and (s.canceled_at is null or s.canceled_at >= w.ends)) as live_at_end,
    (s.started_at >= w.starts and s.started_at < w.ends) as began_in_month,
    (s.canceled_at >= w.starts and s.canceled_at < w.ends) as ended_in_month
from s
join windows w on w.session = s.session
