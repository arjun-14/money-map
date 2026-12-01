-- One row per payout: the bank transfer that bundles balance transactions together.
select
    coalesce(session, '') as session,
    payout_id,
    amount,
    currency,
    created,
    arrival_date,
    status
from {{ source('stripe_raw', 'raw_payouts') }}
