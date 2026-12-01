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
    def __init__(self, all_txns, payouts, carried):
        self.carried = carried  # payout id -> the transaction ids Stripe lists for it
        self.all_txns = all_txns
        self.v1 = SimpleNamespace(
            balance_transactions=SimpleNamespace(list=self._txns),
            payouts=SimpleNamespace(list=lambda params=None: paged(payouts)),
        )

    def _txns(self, params=None):
        payout = (params or {}).get("payout")
        if payout is None:
            return paged(self.all_txns)
        return paged([t for t in self.all_txns if t.id in self.carried[payout]])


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
    # Stripe lists the payout's own row among the transactions of that payout, too.
    return StripeGateway(client=StubClient(txns, payouts, {"po_1": {"txn_c1", "txn_po"}}))


def test_balance_transactions_become_plain_integer_rows():
    rows = {t.txn_id: t for t in gateway().list_balance_transactions()}

    assert rows["txn_c1"] == BalanceTxn(
        "txn_c1", "charge", "charge", 900, 56, 844, "usd", 1793750400, 1793923200, "charge txn_c1", "ch_1", "po_1",
    )
    assert (rows["txn_dp"].category, rows["txn_dp"].amount, rows["txn_dp"].fee, rows["txn_dp"].net) == ("dispute", -900, 1500, -2400)


def test_each_row_knows_which_payout_carried_it():
    rows = {t.txn_id: t for t in gateway().list_balance_transactions()}

    assert rows["txn_c1"].payout_id == "po_1"
    assert rows["txn_c2"].payout_id is None  # not paid out yet


def test_the_payouts_own_row_is_not_counted_as_something_it_carried():
    rows = {t.txn_id: t for t in gateway().list_balance_transactions()}

    assert rows["txn_po"].payout_id is None


def test_payouts_are_read_with_their_arrival_date():
    assert gateway().list_payouts() == [PayoutRecord("po_1", 844, "usd", 1793800000, 1794000000, "paid")]
