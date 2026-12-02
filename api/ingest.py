"""Copy Stripe's balance transactions, payouts, and the latest run's subscriptions and invoices into DuckDB, ready for the dbt models.

Stripe is the source of truth, so each run replaces the copy: rows that changed are updated and rows
that no longer exist in Stripe (a reset sandbox) disappear. Safe to run again at any time.

Each visitor's app is copied on its own (rows carry their session id; '' is SafePlate). Stripe has one
shared ledger, so a charge is claimed by its customer: a visitor gets the charges of the customers made
for them, and SafePlate gets everything those customers did not make.
"""

from dataclasses import asdict

from api.gateway import RunMetrics


def _replace(con, table: str, records: list, session: str) -> None:
    con.execute("BEGIN")
    try:
        con.execute(f"DELETE FROM {table} WHERE coalesce(session, '') = ?", [session])
        for record in records:
            values = {**asdict(record), "session": session}
            con.execute(
                f"INSERT INTO {table} ({', '.join(values)}) VALUES ({', '.join('?' for _ in values)})",
                list(values.values()),
            )
        con.execute("COMMIT")
    except Exception:
        con.execute("ROLLBACK")
        raise


def _customers(con, session: str | None) -> set[str]:
    """The customers made for one visitor, or (with no session) for every visitor."""
    if session:
        rows = con.execute("SELECT customer_id FROM visitor_customers WHERE session = ?", [session]).fetchall()
    else:
        rows = con.execute("SELECT customer_id FROM visitor_customers").fetchall()
    return {r[0] for r in rows}


def ingest(
    stripe, con, session: str | None = None, run_id: str | None = None, year_clock_ids: list[str] | None = None
) -> None:
    """SafePlate names its latest run. A visitor names the clocks their year was played on, once it has been."""
    key = session or ""
    # Read everything from Stripe first, so a failed call leaves the old copy untouched.
    if session:
        txns = stripe.list_balance_transactions(only_customers=_customers(con, session))
        payouts = []  # Stripe pays out the whole account's balance, so a payout is not one app's
        metrics = stripe.read_clock_metrics(year_clock_ids) if year_clock_ids else RunMetrics([], [], [])
    else:
        txns = stripe.list_balance_transactions(exclude_customers=_customers(con, None))
        payouts = stripe.list_payouts()
        metrics = stripe.read_run_metrics(run_id)
    _replace(con, "raw_balance_transactions", txns, key)
    _replace(con, "raw_payouts", payouts, key)
    _replace(con, "raw_subscriptions", metrics.subscriptions, key)
    _replace(con, "raw_invoices", metrics.invoices, key)
    _replace(con, "raw_invoice_lines", metrics.lines, key)
