"""Copy Stripe's balance transactions, payouts, and the latest run's subscriptions and invoices into DuckDB, ready for the dbt models.

Stripe is the source of truth, so each run replaces the copy: rows that changed are updated and rows
that no longer exist in Stripe (a reset sandbox) disappear. Safe to run again at any time.

Each visitor's app is copied on its own (rows carry their session id; '' is SafePlate). Stripe has one
shared ledger, so a charge is claimed by its customer: a visitor gets the charges of the customers in
their latest year, and SafePlate gets everything no visitor's customer made.
"""

from dataclasses import asdict, dataclass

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


@dataclass(frozen=True)
class Year:
    """One visitor's year: whose charges are theirs, and the clocks it was played on."""

    run_id: str
    customer_ids: set[str]
    clock_ids: list[str]


def save_copied_year(con, session: str, year: Year | None) -> None:
    """Call once the models are built, so a screen never takes an older copy for this year."""
    if year:
        con.execute("INSERT OR REPLACE INTO copied_years VALUES (?, ?)", [session, year.run_id])
    else:
        con.execute("DELETE FROM copied_years WHERE session = ?", [session])


def is_copied(con, session: str, year: Year) -> bool:
    row = con.execute("SELECT run_id FROM copied_years WHERE session = ?", [session]).fetchone()
    return row is not None and row[0] == year.run_id


def _every_visitors_customers(con) -> set[str]:
    return {r[0] for r in con.execute("SELECT customer_id FROM visitor_customers").fetchall()}


def ingest(stripe, con, session: str | None = None, run_id: str | None = None, year: Year | None = None) -> None:
    """SafePlate names its latest run. A visitor names their year, if there is one to show."""
    key = session or ""
    # Read everything from Stripe first, so a failed call leaves the old copy untouched.
    if session:
        txns = stripe.list_balance_transactions(only_customers=year.customer_ids) if year else []
        payouts = []  # Stripe pays out the whole account's balance, so a payout is not one app's
        metrics = stripe.read_clock_metrics(year.clock_ids) if year else RunMetrics([], [], [])
    else:
        txns = stripe.list_balance_transactions(exclude_customers=_every_visitors_customers(con))
        payouts = stripe.list_payouts()
        metrics = stripe.read_run_metrics(run_id)
    _replace(con, "raw_balance_transactions", txns, key)
    _replace(con, "raw_payouts", payouts, key)
    _replace(con, "raw_subscriptions", metrics.subscriptions, key)
    _replace(con, "raw_invoices", metrics.invoices, key)
    _replace(con, "raw_invoice_lines", metrics.lines, key)
