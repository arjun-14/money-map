"""StripeGateway reads balance transactions and payouts from Stripe's real object shapes."""

from types import SimpleNamespace

from stripe import StripeObject

from api.gateway import BalanceTxn, PayoutRecord, StripeGateway


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def paged(items):
    """What the SDK's list calls return: iterating auto_paging_iter() walks every page."""
    return SimpleNamespace(auto_paging_iter=lambda: iter(items))


def txn(txn_id, type_, category, amount, fee, source, created=1793750400):
    return obj({
        "id": txn_id, "object": "balance_transaction", "type": type_, "reporting_category": category,
        "amount": amount, "fee": fee, "net": amount - fee, "currency": "usd", "created": created,
        "available_on": created + 172800, "description": f"{type_} {txn_id}", "source": source,
    })


class StubClient:
    def __init__(self, all_txns, payouts):
        self.all_txns = all_txns
        self.v1 = SimpleNamespace(
            balance_transactions=SimpleNamespace(list=self._txns),
            payouts=SimpleNamespace(list=lambda params=None: paged(payouts)),
        )

    def _txns(self, params=None):
        # Stripe refuses this for manual payouts ("can only be filtered on automatic transfers").
        assert "payout" not in (params or {}), "never ask Stripe for the transactions of a payout"
        return paged(self.all_txns)


def gateway():
    txns = [
        txn("txn_c1", "charge", "charge", 900, 56, "ch_1"),
        txn("txn_c2", "charge", "charge", 900, 56, "ch_2"),
        txn("txn_re", "refund", "refund", -900, 0, "re_1"),
        txn("txn_dp", "adjustment", "dispute", -900, 1500, "dp_1"),
        txn("txn_po", "payout", "payout", -844, 0, "po_1"),
    ]
    payouts = [obj({
        "id": "po_1", "amount": 844, "currency": "usd", "created": 1793800000,
        "arrival_date": 1794000000, "status": "paid",
    })]
    return StripeGateway(client=StubClient(txns, payouts))


def test_balance_transactions_become_plain_integer_rows():
    rows = {t.txn_id: t for t in gateway().list_balance_transactions()}

    assert rows["txn_c1"] == BalanceTxn(
        "txn_c1", "charge", "charge", 900, 56, 844, "usd", 1793750400, 1793923200, "charge txn_c1", "ch_1",
    )
    assert (rows["txn_dp"].category, rows["txn_dp"].amount, rows["txn_dp"].fee, rows["txn_dp"].net) == ("dispute", -900, 1500, -2400)


def test_a_payout_is_the_row_that_takes_its_amount_out_of_the_balance():
    rows = {t.txn_id: t for t in gateway().list_balance_transactions()}

    assert (rows["txn_po"].category, rows["txn_po"].net, rows["txn_po"].source_id) == ("payout", -844, "po_1")


def test_payouts_are_read_with_their_arrival_date():
    assert gateway().list_payouts() == [PayoutRecord("po_1", 844, "usd", 1793800000, 1794000000, "paid")]
