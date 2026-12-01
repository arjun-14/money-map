"""Founder metrics: read the dbt marts built over the latest time machine run."""

COLUMNS = (
    "month", "currency", "starting_mrr", "new_mrr", "cancelled_mrr", "mrr",
    "subscribers_at_start", "new_subscribers", "cancelled_subscribers", "active_subscribers",
    "charged", "fees", "net", "failed_payments", "recovered_payments",
)


class MetricsStore:
    """Reads fct_metrics_monthly. Before the first build the marts do not exist, which reads as no data."""

    def __init__(self, con):
        self._db = con

    @property
    def con(self):
        return self._db.cursor()

    def read(self, session: str | None = None) -> dict:
        import duckdb

        key = session or ""
        try:
            rows = self.con.execute(
                f"SELECT {', '.join(COLUMNS)} FROM fct_metrics_monthly WHERE session = ? ORDER BY month", [key]
            ).fetchall()
            customers = self.con.execute(
                "SELECT count(*) FROM raw_subscriptions WHERE coalesce(session, '') = ?", [key]
            ).fetchone()[0]
        except duckdb.CatalogException:
            rows, customers = [], 0
        months = [dict(zip(COLUMNS, row)) for row in rows]
        return {
            "currency": months[0]["currency"] if months else "usd",
            "customers": customers,
            "months": [{k: v for k, v in m.items() if k != "currency"} for m in months],
        }
