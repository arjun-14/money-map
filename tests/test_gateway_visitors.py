"""The real gateway, against Stripe's object shapes, reads only one visitor's charges from the shared ledger."""

from types import SimpleNamespace

from stripe import StripeObject
from stripe import _error as stripe_error

from api.gateway import BalanceTxn, StripeGateway


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def paged(items):
    """What the SDK's list calls return: iterating auto_paging_iter() walks every page."""
    return SimpleNamespace(auto_paging_iter=lambda: iter(items))


def customer_charge(charge_id, customer, txn_id):
    """A charge as Stripe returns it with its balance transaction expanded."""
    return obj({
        "id": charge_id, "object": "charge", "customer": customer, "payment_intent": f"pi_{charge_id}",
        "balance_transaction": {
            "id": txn_id, "object": "balance_transaction", "type": "charge", "reporting_category": "charge",
            "amount": 900, "fee": 56, "net": 844, "currency": "usd", "created": 1793750400,
            "available_on": 1793923200, "description": f"charge {txn_id}", "source": charge_id,
        },
    })


class ChargesClient:
    """Stripe's way to ask for one customer's charges and invoices. It offers no way to read the whole ledger."""

    def __init__(self, charges_by_customer):
        self.charge_calls: list[dict] = []
        self.charges_by_customer = charges_by_customer
        self.invoices_by_customer: dict[str, list] = {}
        self.v1 = SimpleNamespace(
            charges=SimpleNamespace(list=self._charges),
            invoices=SimpleNamespace(list=lambda params=None: paged(self.invoices_by_customer.get(params["customer"], []))),
        )

    def _charges(self, params=None):
        self.charge_calls.append(params)
        return paged(self.charges_by_customer.get(params["customer"], []))


def ledger_client():
    return ChargesClient({"cus_visitor": [customer_charge("ch_mine", "cus_visitor", "txn_mine")]})


def ids(rows):
    return {t.txn_id for t in rows}


def test_a_visitor_gets_their_own_customers_charges_as_plain_integer_rows():
    client = ledger_client()

    rows = StripeGateway(client=client).list_balance_transactions({"cus_visitor"})

    assert rows == [BalanceTxn(
        "txn_mine", "charge", "charge", 900, 56, 844, "usd", 1793750400, 1793923200, "charge txn_mine", "ch_mine",
    )]
    assert client.charge_calls == [{"customer": "cus_visitor", "limit": 100, "expand": ["data.balance_transaction"]}]


def test_a_customer_stripe_no_longer_has_is_skipped_rather_than_stopping_the_read():
    client = ledger_client()
    charges = client.v1.charges.list

    def gone(params=None):
        if params["customer"] == "cus_deleted":
            raise stripe_error.InvalidRequestError("No such customer", "customer", code="resource_missing")
        return charges(params)

    client.v1.charges.list = gone

    rows = StripeGateway(client=client).list_balance_transactions({"cus_deleted", "cus_visitor"})

    assert ids(rows) == {"txn_mine"}


def test_a_visitors_charge_is_dated_by_the_invoice_on_the_sandbox_clock_not_by_the_real_ledger_time():
    client = ledger_client()  # txn_mine is stamped with real time by Stripe
    real = client.charges_by_customer["cus_visitor"][0].balance_transaction.created
    simulated = real + 60 * 60 * 24 * 300
    client.invoices_by_customer["cus_visitor"] = [obj({
        "id": "in_1", "created": simulated,
        "payments": {"data": [{"payment": {"type": "payment_intent", "payment_intent": "pi_ch_mine"}}]},
    })]

    rows = StripeGateway(client=client).list_balance_transactions({"cus_visitor"})

    assert rows[0].created == simulated != real


def test_a_failed_charge_has_no_balance_transaction_and_is_left_out():
    client = ledger_client()
    failed = obj({"id": "ch_failed", "object": "charge", "customer": "cus_visitor", "balance_transaction": None})
    client.charges_by_customer["cus_visitor"].append(failed)

    rows = StripeGateway(client=client).list_balance_transactions({"cus_visitor"})

    assert ids(rows) == {"txn_mine"}
