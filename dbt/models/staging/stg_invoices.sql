-- One row per invoice of the latest run, with the sandbox-clock month it was billed in.
-- A payment "failed" when its first attempt did not work: Stripe tried more than once, or it is still
-- unpaid after trying. It "recovered" when a later attempt got paid.
select
    coalesce(session, '') as session,
    invoice_id,
    customer_id,
    status,
    total,
    amount_paid,
    currency,
    created,
    attempt_count,
    fee,
    net,
    strftime(make_timestamp(created * 1000000), '%Y-%m') as month,
    (attempt_count > 1 or (status <> 'paid' and attempt_count > 0)) as first_attempt_failed,
    (status = 'paid' and attempt_count > 1) as recovered
from {{ source('stripe_raw', 'raw_invoices') }}
