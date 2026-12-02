"""Charges in a November in the sandbox."""

from api.gateway import BalanceTxn

NOV_1_2026 = 1793491200
DAY = 86400


def charge(n: int, day: int = 5) -> BalanceTxn:
    return BalanceTxn(
        f"txn_charge_{n}", "charge", "charge", 900, 56, 844, "usd",
        NOV_1_2026 + day * DAY, NOV_1_2026 + (day + 2) * DAY, "Subscription creation", f"ch_{n}",
    )


def november_charges() -> list[BalanceTxn]:
    """Ten $9 charges, one a day."""
    return [charge(i, day=i) for i in range(1, 11)]
