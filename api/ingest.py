"""Copy one visitor's balance transactions, subscriptions and invoices from Stripe into DuckDB, ready for the
dbt models.

Stripe is the source of truth, so each run replaces the visitor's copy: rows that changed are updated and rows
that no longer exist in Stripe (a reset sandbox) disappear. Safe to run again at any time.

Rows carry their visitor's session id. Stripe has one shared ledger, so a charge is claimed by its customer:
a visitor gets the charges of the customers in their latest year.
"""

from dataclasses import asdict, dataclass

from api.gateway import RunMetrics


def _replace(con, table: str, records: list, session: str) -> None:
    con.execute("BEGIN")
    try:
        con.execute(f"DELETE FROM {table} WHERE session = ?", [session])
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


def ingest(stripe, con, session: str, year: Year | None = None) -> None:
    """With no year to show, the visitor's copy is emptied."""
    # Read everything from Stripe first, so a failed call leaves the old copy untouched.
    txns = stripe.list_balance_transactions(year.customer_ids) if year else []
    metrics = stripe.read_clock_metrics(year.clock_ids) if year else RunMetrics([], [], [])
    _replace(con, "raw_balance_transactions", txns, session)
    _replace(con, "raw_subscriptions", metrics.subscriptions, session)
    _replace(con, "raw_invoices", metrics.invoices, session)
    _replace(con, "raw_invoice_lines", metrics.lines, session)
