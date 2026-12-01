"""The upgrade demo: a monthly customer switches to yearly part way through a month."""

import json
import time
import uuid
from dataclasses import asdict

from api.gateway import UpgradeSetup
from api.runs import month_start

DAY = 86400
FIRST_DAY, LAST_DAY = 2, 30  # a day inside December 2026: the signup invoice already covers the 1st


class AlreadyUpgraded(Exception):
    """This customer already switched to yearly. A test clock only moves forward, so start a new one."""


def proration_date(day: int) -> int:
    """Noon UTC on that December day. Preview and update use the same value, so their math is identical."""
    return month_start(0) + (day - 1) * DAY + 12 * 3600


def new_upgrade_id() -> str:
    return uuid.uuid4().hex[:8]


class UpgradeStore:
    """The latest upgrade demo in DuckDB, so a confirmed upgrade can be shown again without asking Stripe."""

    def __init__(self, con):
        self._db = con

    @property
    def con(self):
        return self._db.cursor()

    def create(self, upgrade_id: str, setup: UpgradeSetup) -> None:
        self.con.execute(
            "INSERT INTO upgrades (upgrade_id, customer_name, clock_id, customer_id, subscription_id, item_id, status, session) "
            "VALUES (?, ?, ?, ?, ?, ?, 'ready', ?)",
            [upgrade_id, setup.customer_name, setup.clock_id, setup.customer_id, setup.subscription_id, setup.item_id,
             setup.session],
        )

    def confirm(self, upgrade_id: str, day: int, result: dict) -> None:
        self.con.execute(
            "UPDATE upgrades SET status = 'confirmed', day = ?, result_json = ? WHERE upgrade_id = ?",
            [day, json.dumps(result), upgrade_id],
        )

    def last_id(self, session: str | None = None) -> str | None:
        row = self.con.execute(
            "SELECT upgrade_id FROM upgrades WHERE session IS NOT DISTINCT FROM ? "
            "ORDER BY created_at DESC, rowid DESC LIMIT 1", [session],
        ).fetchone()
        return row[0] if row else None

    def get(self, upgrade_id: str) -> dict | None:
        row = self.con.execute(
            "SELECT customer_name, clock_id, customer_id, subscription_id, item_id, status, day, result_json, session "
            "FROM upgrades WHERE upgrade_id = ?", [upgrade_id],
        ).fetchone()
        if row is None:
            return None
        name, clock, customer, sub, item, status, day, result, session = row
        return {
            "upgrade_id": upgrade_id, "customer_name": name, "status": status, "day": day,
            "result": json.loads(result) if result else None,
            "setup": UpgradeSetup(name, clock, customer, sub, item, session),
        }


def public(upgrade: dict) -> dict:
    """What the browser sees: never the Stripe object ids."""
    return {k: v for k, v in upgrade.items() if k != "setup"}


def confirm_upgrade(gateway, store: UpgradeStore, upgrade: dict, day: int, sleep=time.sleep) -> dict:
    """Move the clock to the chosen day, switch the plan, and save the invoice Stripe created."""
    if upgrade["status"] != "ready":
        raise AlreadyUpgraded(upgrade["upgrade_id"])
    setup, at = upgrade["setup"], proration_date(day)
    gateway.advance_run_clock(setup.clock_id, at)
    while not gateway.run_clock_ready(setup.clock_id):
        sleep(1.5)
    # Preview once more with the clock at the upgrade date, then change the plan, so the saved result
    # holds both numbers and "preview equals invoice" can be shown (and checked) after a reload.
    preview = gateway.preview_upgrade(setup, at)
    invoice = gateway.apply_upgrade(setup, at)
    result = {**asdict(invoice), "preview_total": preview.total}
    store.confirm(upgrade["upgrade_id"], day, result)
    return result
