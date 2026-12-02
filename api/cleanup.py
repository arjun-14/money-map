"""Visitor data lives for 24 hours. Expired apps are found in Stripe itself, so a wiped database cannot hide one."""

import duckdb

MAX_AGE = 24 * 3600
SESSION_TABLES = ("upgrades", "payments", "visitor_customers", "first_customers", "copied_years")
# What dbt built from the raw rows. Deleting the raw rows alone leaves these stale until the next build,
# so a visitor who replaced their app would still see the old app's money on every screen.
MART_TABLES = (
    "fct_flow_payouts", "fct_flow_transactions", "fct_metrics_monthly", "fct_period_flow",
    "fct_playground_customers", "fct_subscription_months",
)
RAW_TABLES = ("raw_balance_transactions", "raw_payouts", "raw_subscriptions", "raw_invoices", "raw_invoice_lines")


def remove_saved_rows(con, session: str) -> None:
    """Everything DuckDB saved for one visitor. SafePlate's rows have no session and are never matched."""
    for table in ("run_months", "run_lanes"):  # these know their run, not their visitor
        con.execute(f"DELETE FROM {table} WHERE run_id IN (SELECT run_id FROM runs WHERE session = ?)", [session])
    con.execute("DELETE FROM runs WHERE session = ?", [session])
    for table in SESSION_TABLES:
        con.execute(f"DELETE FROM {table} WHERE session = ?", [session])
    for table in RAW_TABLES:
        con.execute(f"DELETE FROM {table} WHERE session = ?", [session])
    for table in MART_TABLES:
        try:
            con.execute(f"DELETE FROM {table} WHERE session = ?", [session])
        except duckdb.CatalogException:
            pass  # dbt has not built this one yet: nothing stale to remove


def remove_visitor(stripe, con, session: str) -> None:
    """Stripe first: if it fails the saved rows stay, so the next cleanup still knows what to retry."""
    stripe.delete_visitor_data(session)
    remove_saved_rows(con, session)


def expired_sessions(stripe, now: float, max_age: float = MAX_AGE) -> list[str]:
    return [app.session for app in stripe.list_visitor_apps() if app.created < now - max_age]


def cleanup_expired(stripe, con, now: float, max_age: float = MAX_AGE) -> list[str]:
    """Remove every app older than `max_age`. One failing visitor never stops the others; returns who was removed."""
    removed = []
    for session in expired_sessions(stripe, now, max_age):
        try:
            remove_visitor(stripe, con, session)
        except Exception as e:  # noqa: BLE001 - keep going, the next run tries again
            print(f"Could not clean up {session}: {e}")
            continue
        removed.append(session)
    return removed
