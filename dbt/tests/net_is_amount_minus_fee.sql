-- Every balance transaction satisfies net = amount - fee. A row that does not is bad data.
select txn_id, amount, fee, net
from {{ ref('stg_balance_transactions') }}
where net <> amount - fee
