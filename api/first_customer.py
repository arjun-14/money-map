"""The visitor's first customer: the one who paid on Your first dollar and lives on a test clock."""

from dataclasses import astuple, dataclass


@dataclass(frozen=True)
class FirstCustomer:
    session: str
    customer_id: str
    clock_id: str
    subscription_id: str
    anchor: int  # the checkout time on the clock, unix seconds: the day every billing period starts on


class FirstCustomerStore:
    """One per visitor. A newer payment takes the place of the older one."""

    def __init__(self, db):
        self._db = db

    def get(self, session: str) -> FirstCustomer | None:
        row = self._db.cursor().execute(
            "SELECT session, customer_id, clock_id, subscription_id, anchor FROM first_customers WHERE session = ?",
            [session],
        ).fetchone()
        return FirstCustomer(*row) if row else None

    def save(self, first: FirstCustomer) -> None:
        self._db.cursor().execute(
            "INSERT OR REPLACE INTO first_customers (session, customer_id, clock_id, subscription_id, anchor) "
            "VALUES (?, ?, ?, ?, ?)",
            list(astuple(first)),
        )
