"""A small November in the sandbox: six $9 charges, one refund, one dispute and one payout."""

import dataclasses

from api.gateway import BalanceTxn, PayoutRecord

NOV_1_2026 = 1793491200
DAY = 86400
DEC_2_2026 = 1796083200 + DAY


def charge(n: int, payout_id: str | None = None, day: int = 5) -> BalanceTxn:
    return BalanceTxn(
        f"txn_charge_{n}", "charge", "charge", 900, 56, 844, "usd",
        NOV_1_2026 + day * DAY, NOV_1_2026 + (day + 2) * DAY, "Subscription creation", f"ch_{n}", payout_id,
    )


def refund(n: int = 1) -> BalanceTxn:
    # Stripe keeps the fee it already took on the original charge, so a refund moves only the gross.
    return BalanceTxn(
        f"txn_refund_{n}", "refund", "refund", -900, 0, -900, "usd",
        NOV_1_2026 + 12 * DAY, NOV_1_2026 + 12 * DAY, "REFUND FOR CHARGE", f"re_{n}", None,
    )


def dispute(n: int = 1) -> BalanceTxn:
    # A lost dispute takes the money back and adds a $15 dispute fee.
    return BalanceTxn(
        f"txn_dispute_{n}", "adjustment", "dispute", -900, 1500, -2400, "usd",
        NOV_1_2026 + 15 * DAY, NOV_1_2026 + 15 * DAY, "Chargeback withdrawal", f"dp_{n}", None,
    )


def payout_txn(amount: int, payout_id: str = "po_1") -> BalanceTxn:
    return BalanceTxn(
        f"txn_{payout_id}", "payout", "payout", -amount, 0, -amount, "usd",
        NOV_1_2026 + 20 * DAY, NOV_1_2026 + 20 * DAY, "STRIPE PAYOUT", payout_id, None,
    )


def november() -> tuple[list[BalanceTxn], list[PayoutRecord]]:
    """Ten charges; payout po_1 carried charges 1-7 and the refund to the bank ($50.08).
    Charges 8-10 and the dispute are still on the way: $25.32 in, $24.00 out."""
    paid = [charge(i, "po_1", day=i) for i in range(1, 8)]
    waiting = [charge(i, day=i) for i in range(8, 11)]
    carried_refund = dataclasses.replace(refund(), payout_id="po_1")
    txns = paid + waiting + [carried_refund, dispute(), payout_txn(5008)]
    payouts = [PayoutRecord("po_1", 5008, "usd", NOV_1_2026 + 20 * DAY, DEC_2_2026, "paid")]
    return txns, payouts
