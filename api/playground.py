"""Pricing playground: the latest time machine year's customers, to be rerun at other prices."""

COLUMNS = ("name", "interval", "price", "charges", "charged", "fees", "net")


class PlaygroundStore:
    """Reads fct_playground_customers. Before the first build the mart does not exist, which reads as no data."""

    def __init__(self, con):
        self._db = con

    def read(self, session: str | None = None) -> dict:
        import duckdb

        try:
            rows = self._db.cursor().execute(
                f"SELECT {', '.join(COLUMNS)}, currency FROM fct_playground_customers WHERE session = ? ORDER BY name",
                [session or ""],
            ).fetchall()
        except duckdb.CatalogException:
            rows = []
        return {
            "currency": rows[0][-1] if rows else "usd",
            "customers": [dict(zip(COLUMNS, row[:-1])) for row in rows],
        }
