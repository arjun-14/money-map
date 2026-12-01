-- One row per transaction per step of the money flow. The amount is signed from the founder's point
-- of view: money in is positive, fees, refunds and disputes are negative.
-- A charge appears twice: once in "charges" (the $9) and once in "fees" (what Stripe kept).
-- "payouts" lists the transactions a payout carried to the bank, at their net amount.
with t as (select * from {{ ref('stg_balance_transactions') }}),

lines as (
    select 'charges' as step, * , amount as step_amount from t where category = 'charge'
    union all
    select 'fees', *, -fee from t where fee <> 0 and category <> 'payout'
    union all
    select 'refunds', *, amount from t where category = 'refund'
    union all
    select 'disputes', *, amount from t where category in ('dispute', 'dispute_reversal')
    union all
    select 'payouts', *, net from t where category <> 'payout' and payout_id is not null
)

select
    step,
    month,
    currency,
    txn_id,
    type,
    description,
    source_id,
    payout_id,
    created,
    step_amount as amount
from lines
