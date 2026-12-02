-- One row per transaction per step of the money flow. The amount is signed from the founder's point
-- of view: money in is positive, fees are negative.
-- A charge appears twice: once in "charges" (the $9) and once in "fees" (what Stripe kept).
with t as (select * from {{ ref('stg_balance_transactions') }} where category = 'charge'),

lines as (
    select 'charges' as step, * , amount as step_amount from t
    union all
    select 'fees', *, -fee from t where fee <> 0
)

select
    session,
    step,
    month,
    currency,
    txn_id,
    type,
    description,
    source_id,
    created,
    step_amount as amount
from lines
