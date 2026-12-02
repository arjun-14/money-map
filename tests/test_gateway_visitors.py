"""The real gateway, against Stripe's object shapes, keeps visitors apart in the one shared sandbox."""

from types import SimpleNamespace

from stripe import StripeObject
from stripe import _error as stripe_error

from api.gateway import StripeGateway
from tests.test_gateway_flow import StubClient as LedgerClient, paged as ledger_paged, txn
from tests.test_gateway_metrics import clock, obj, paged

SESSION = "mm_" + "a" * 22


def test_a_visitors_run_clocks_are_named_with_their_session_and_safeplates_are_not():
    created = []
    client = SimpleNamespace(v1=SimpleNamespace(
        test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(
            create=lambda params: created.append(params["name"]) or obj({"id": f"clk_{len(created)}"})
        )),
        customers=SimpleNamespace(create=lambda params: obj({"id": "cus_1"})),
        subscriptions=SimpleNamespace(create=lambda params: obj({"id": "sub_1"})),
        products=SimpleNamespace(list=lambda params: SimpleNamespace(data=[obj({
            "id": "prod_v", "name": "TaskTide", "description": None, "metadata": {"session": SESSION}})])),
        prices=SimpleNamespace(list=lambda params: SimpleNamespace(data=[obj({
            "id": "price_m", "unit_amount": 1200, "currency": "usd", "recurring": {"interval": "month"}})])),
    ))
    gateway = StripeGateway(client=client)

    gateway.create_run_clocks("run1", [{"name": "Priya", "interval": "month"}], session=SESSION)

    assert created == [f"Money Map run run1@{SESSION} Priya"]


def test_one_run_is_read_by_its_id_even_when_it_is_not_the_newest_clock():
    from tests.test_gateway_metrics import StubClient

    stub = StubClient()
    newer = clock("clk_newer", f"Money Map run cccc@{SESSION} Lena", created=500)
    original = stub.v1.test_helpers.test_clocks.list
    stub.v1.test_helpers.test_clocks.list = lambda params=None: paged(list(original().data) + [newer])
    customers = stub.v1.customers.list
    stub.v1.customers.list = lambda params: paged([]) if params["test_clock"] == "clk_newer" else customers(params)

    metrics = StripeGateway(client=stub).read_run_metrics("bbbb")  # asked for by id, though cccc is newer

    assert {s.customer_id for s in metrics.subscriptions} == {"cus_priya", "cus_marco"}


def test_visitor_runs_are_not_mistaken_for_safeplates_latest_run():
    from tests.test_gateway_metrics import StubClient

    stub = StubClient()
    visitor_clock = clock("clk_visitor", f"Money Map run vvvv@{SESSION} Priya", created=999)
    original = stub.v1.test_helpers.test_clocks.list
    stub.v1.test_helpers.test_clocks.list = lambda params=None: paged(list(original().data) + [visitor_clock])
    stub.v1.customers.list = lambda params, _l=stub.v1.customers.list: (
        paged([]) if params["test_clock"] == "clk_visitor" else _l(params)
    )

    metrics = StripeGateway(client=stub).read_run_metrics()  # SafePlate asks for "the latest"

    assert {s.customer_id for s in metrics.subscriptions} == {"cus_priya", "cus_marco"}  # the newest SafePlate run


def customer_charge(charge_id, customer, txn_id):
    """A charge as Stripe returns it with its balance transaction expanded."""
    return obj({
        "id": charge_id, "object": "charge", "customer": customer, "payment_intent": f"pi_{charge_id}",
        "balance_transaction": txn(txn_id, "charge", "charge", 900, 56, charge_id),
    })


class LedgerWithCharges(LedgerClient):
    """The shared ledger, plus Stripe's way to ask for one customer's charges."""

    def __init__(self, txns, charges_by_customer):
        super().__init__(txns, [])
        self.charge_calls: list[dict] = []
        self.ledger_calls: list[dict] = []
        self.charges_by_customer = charges_by_customer
        self.invoices_by_customer: dict[str, list] = {}
        ledger = self.v1.balance_transactions.list
        self.v1.balance_transactions.list = lambda params=None: self.ledger_calls.append(params) or ledger(params)
        self.v1.charges = SimpleNamespace(list=self._charges)
        self.v1.invoices = SimpleNamespace(list=lambda params=None: ledger_paged(self.invoices_by_customer.get(params["customer"], [])))

    def _charges(self, params=None):
        self.charge_calls.append(params)
        return ledger_paged(self.charges_by_customer.get(params["customer"], []))


def ledger_client():
    mine = customer_charge("ch_mine", "cus_visitor", "txn_mine")
    txns = [
        txn("txn_mine", "charge", "charge", 900, 56, "ch_mine"),
        txn("txn_safeplate", "charge", "charge", 900, 56, "ch_safeplate"),
        txn("txn_po", "payout", "payout", -844, 0, "po_1"),
    ]
    return LedgerWithCharges(txns, {"cus_visitor": [mine]})


def ids(rows):
    return {t.txn_id for t in rows}


def test_a_visitor_gets_the_balance_transactions_of_their_own_customers_charges_and_nothing_else():
    client = ledger_client()

    rows = StripeGateway(client=client).list_balance_transactions(only_customers={"cus_visitor"})

    assert ids(rows) == {"txn_mine"}
    assert rows[0].source_id == "ch_mine"
    assert client.charge_calls == [{"customer": "cus_visitor", "limit": 100, "expand": ["data.balance_transaction"]}]
    assert client.ledger_calls == []  # the whole sandbox ledger is never read for one visitor


def test_safeplate_leaves_out_the_charges_of_visitors_customers_but_keeps_payouts():
    client = ledger_client()

    rows = StripeGateway(client=client).list_balance_transactions(exclude_customers={"cus_visitor"})

    assert ids(rows) == {"txn_safeplate", "txn_po"}
    assert all("expand" not in (p or {}) for p in client.ledger_calls)  # one plain pass over the ledger, as before


def test_a_customer_stripe_no_longer_has_is_skipped_rather_than_stopping_the_read():
    client = ledger_client()
    charges = client.v1.charges.list

    def gone(params=None):
        if params["customer"] == "cus_deleted":
            raise stripe_error.InvalidRequestError("No such customer", "customer", code="resource_missing")
        return charges(params)

    client.v1.charges.list = gone

    rows = StripeGateway(client=client).list_balance_transactions(exclude_customers={"cus_deleted", "cus_visitor"})

    assert ids(rows) == {"txn_safeplate", "txn_po"}


def test_asking_for_everything_reads_the_ledger_once_and_looks_up_no_customers():
    client = ledger_client()

    rows = StripeGateway(client=client).list_balance_transactions()

    assert ids(rows) == {"txn_mine", "txn_safeplate", "txn_po"}
    assert client.charge_calls == []


def test_a_visitors_charge_is_dated_by_the_invoice_on_the_sandbox_clock_not_by_the_real_ledger_time():
    client = ledger_client()  # txn_mine is stamped with real time by Stripe
    real = client.charges_by_customer["cus_visitor"][0].balance_transaction.created
    simulated = real + 60 * 60 * 24 * 300
    client.invoices_by_customer["cus_visitor"] = [obj({
        "id": "in_1", "created": simulated,
        "payments": {"data": [{"payment": {"type": "payment_intent", "payment_intent": "pi_ch_mine"}}]},
    })]

    rows = StripeGateway(client=client).list_balance_transactions(only_customers={"cus_visitor"})

    assert rows[0].created == simulated != real
