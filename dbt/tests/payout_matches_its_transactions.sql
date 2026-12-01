-- A payout's amount equals the sum of the balance transactions it carried, to the cent.
select p.payout_id, p.amount as payout_amount, coalesce(sum(t.net), 0) as carried
from {{ ref('stg_payouts') }} p
left join {{ ref('stg_balance_transactions') }} t on t.payout_id = p.payout_id and t.category <> 'payout'
group by p.payout_id, p.amount
having p.amount <> coalesce(sum(t.net), 0)
