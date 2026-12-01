-- One row per month and currency: the founder metrics, on the sandbox clock of the latest time machine run.
-- MRR is what live subscriptions are worth per month (a yearly plan counts as a twelfth).
-- starting_mrr + new_mrr - cancelled_mrr = mrr, by construction and checked by a test.
-- Charged, fees and net come from the invoices' own balance transactions, never computed.
with subs as (
    select
        session,
        month,
        currency,
        sum(case when live_at_start then monthly_amount else 0 end) as starting_mrr,
        sum(case when began_in_month then monthly_amount else 0 end) as new_mrr,
        sum(case when ended_in_month then monthly_amount else 0 end) as cancelled_mrr,
        sum(case when live_at_end then monthly_amount else 0 end) as mrr,
        count(case when live_at_start then 1 end) as subscribers_at_start,
        count(case when began_in_month then 1 end) as new_subscribers,
        count(case when ended_in_month then 1 end) as cancelled_subscribers,
        count(case when live_at_end then 1 end) as active_subscribers
    from {{ ref('fct_subscription_months') }}
    group by session, month, currency
),

invoices as (
    select
        i.session,
        month,
        currency,
        sum(amount_paid) as charged,
        sum(fee) as fees,
        sum(net) as net,
        count(case when first_attempt_failed then 1 end) as failed_payments,
        count(case when recovered then 1 end) as recovered_payments
    from {{ ref('stg_invoices') }} i
    group by i.session, month, currency
)

select
    subs.session,
    subs.month,
    subs.currency,
    subs.starting_mrr,
    subs.new_mrr,
    subs.cancelled_mrr,
    subs.mrr,
    subs.subscribers_at_start,
    subs.new_subscribers,
    subs.cancelled_subscribers,
    subs.active_subscribers,
    coalesce(invoices.charged, 0) as charged,
    coalesce(invoices.fees, 0) as fees,
    coalesce(invoices.net, 0) as net,
    coalesce(invoices.failed_payments, 0) as failed_payments,
    coalesce(invoices.recovered_payments, 0) as recovered_payments
from subs
left join invoices using (session, month, currency)
