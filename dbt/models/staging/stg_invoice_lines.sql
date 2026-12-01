-- One row per invoice line. The lines of an invoice must add up to its total.
select
    coalesce(session, '') as session,
    line_id,
    invoice_id,
    amount,
    currency
from {{ source('stripe_raw', 'raw_invoice_lines') }}
