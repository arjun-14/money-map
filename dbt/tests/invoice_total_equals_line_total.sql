-- An invoice's total must equal the sum of its lines, to the cent.
with lines as (
    select invoice_id, sum(amount) as line_total
    from {{ ref('stg_invoice_lines') }}
    group by invoice_id
)
select i.invoice_id, i.total, coalesce(l.line_total, 0) as line_total
from {{ ref('stg_invoices') }} i
left join lines l using (invoice_id)
where i.total <> coalesce(l.line_total, 0)
