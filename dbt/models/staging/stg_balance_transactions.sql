-- One row per Stripe balance transaction, with the UTC month it happened in.
select
    coalesce(session, '') as session,
    txn_id,
    type,
    category,
    amount,
    fee,
    net,
    currency,
    created,
    available_on,
    description,
    source_id,
    strftime(make_timestamp(created * 1000000), '%Y-%m') as month
from {{ source('stripe_raw', 'raw_balance_transactions') }}
