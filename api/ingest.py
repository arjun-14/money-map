"""Copy Stripe's balance transactions, payouts, and the latest run's subscriptions and invoices into DuckDB, ready for the dbt models.

Stripe is the source of truth, so each run replaces the copy: rows that changed are updated and rows
that no longer exist in Stripe (a reset sandbox) disappear. Safe to run again at any time.
"""

from dataclasses import asdict


def _replace(con, table: str, records: list) -> None:
    con.execute("BEGIN")
    try:
        con.execute(f"DELETE FROM {table}")
        for record in records:
            values = asdict(record)
            con.execute(
                f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' for _ in values)})",
                list(values.values()),
            )
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise


def ingest(stripe, con) -> None:
    # Read everything from Stripe first, so a failed call leaves the old copy untouched.
    txns = stripe.list_balance_transactions()
    payouts = stripe.list_payouts()
    metrics = stripe.read_run_metrics()
    _replace(con, "raw_balance_transactions", txns)
    _replace(con, "raw_payouts", payouts)
    _replace(con, "raw_subscriptions", metrics.subscriptions)
    _replace(con, "raw_invoices", metrics.invoices)
    _replace(con, "raw_invoice_lines", metrics.lines)
