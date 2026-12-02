"""Where the money went: run the dbt models over the ingested Stripe data, then read their results."""

import os
import threading
from pathlib import Path

DBT_DIR = Path(__file__).resolve().parent.parent / "dbt"
STEPS = ("charges", "fees")

_dbt_lock = threading.Lock()  # dbt keeps global state, so one build at a time


class ModelsFailed(Exception):
    """A dbt model or test failed, so the numbers cannot be trusted."""


def build_models(db_path: str) -> None:
    """Run `dbt build` (models and their tests) in this process, against the same DuckDB file.

    In-process, because DuckDB lets only one process open a file for writing.
    """
    from dbt.cli.main import dbtRunner

    with _dbt_lock:
        os.environ["DB_PATH"] = db_path
        result = dbtRunner().invoke(
            ["build", "--project-dir", str(DBT_DIR), "--profiles-dir", str(DBT_DIR), "--quiet", "--no-use-colors"]
        )
    if result.exception:
        raise ModelsFailed(str(result.exception))
    failed = [r for r in result.result if r.status in ("error", "fail")]
    if failed:
        raise ModelsFailed("; ".join(f"{r.node.name}: {r.message}" for r in failed))


class FlowStore:
    """Reads the dbt marts. Before the first build they do not exist yet, which reads as an empty flow."""

    def __init__(self, con):
        self._db = con

    @property
    def con(self):
        return self._db.cursor()

    def _query(self, sql: str, params: list | None = None) -> list[tuple]:
        import duckdb

        try:
            return self.con.execute(sql, params or []).fetchall()
        except duckdb.CatalogException:
            return []

    def months(self, session: str) -> list[str]:
        rows = self._query(
            "SELECT DISTINCT month FROM fct_period_flow WHERE session = ? ORDER BY month DESC", [session]
        )
        return [r[0] for r in rows]

    def month(self, month: str, session: str) -> dict:
        row = self._query(
            "SELECT currency, charged, fees, net, charge_count, fee_count "
            "FROM fct_period_flow WHERE month = ? AND session = ?",
            [month, session],
        )
        currency, charged, fees, net, *counts = row[0] if row else ("usd", 0, 0, 0, 0, 0)
        return {
            "month": month, "currency": currency, "charged": charged, "fees": fees, "net": net,
            "counts": dict(zip(STEPS, counts)),
        }

    def transactions(self, month: str, step: str, session: str) -> dict:
        rows = self._query(
            "SELECT txn_id, type, description, source_id, created, amount, currency "
            "FROM fct_flow_transactions WHERE month = ? AND step = ? AND session = ? ORDER BY created, txn_id",
            [month, step, session],
        )
        keys = ["txn_id", "type", "description", "source_id", "created", "amount", "currency"]
        items = [dict(zip(keys, r)) for r in rows]
        return {"month": month, "step": step, "rows": items, "total": sum(i["amount"] for i in items)}
