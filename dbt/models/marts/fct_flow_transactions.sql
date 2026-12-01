-- One row per transaction per step of the money flow. The amount is signed from the founder's point
-- of view: money in is positive, fees, refunds and disputes are negative.
-- A charge appears twice: once in "charges" (the $9) and once in "fees" (what Stripe kept).
-- A payout is the balance transaction that moves money out to the bank, shown as a positive amount.
-- Stripe cannot say which charges a manual payout carried, so payouts are not traced back to charges.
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
    select 'payouts', *, -net from t where category = 'payout'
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
