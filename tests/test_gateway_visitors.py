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
        # A customer with charges is one Stripe still has. Like Stripe, the plain list leaves out a clock's customers.
        self.clock_customers: set[str] = set()
        self.v1.customers = SimpleNamespace(list=lambda params=None: ledger_paged(
            [obj({"id": c}) for c in self.charges_by_customer if (c in self.clock_customers) == bool((params or {}).get("test_clock"))]))
        self.v1.test_helpers = SimpleNamespace(test_clocks=SimpleNamespace(list=lambda params=None: ledger_paged(
            [obj({"id": "clk_1", "name": "Money Map run r1 Priya", "created": 1})] if self.clock_customers else [])))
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
    assert len(client.ledger_calls) == 1  # one pass over the ledger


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


def test_safeplates_year_is_dated_by_invoice_and_drops_charges_of_customers_stripe_deleted():
    sim = 1793750400 + 60 * 60 * 24 * 200
    charge = lambda cid, cust: obj({"id": cid, "object": "charge", "customer": cust, "payment_intent": f"pi_{cid}"})
    txns = [
        txn("txn_now", "charge", "charge", 900, 56, charge("ch_now", "cus_now")),      # this year's customer, still there
        txn("txn_old", "charge", "charge", 900, 56, charge("ch_old", "cus_old")),      # a year played before: customer deleted
        txn("txn_seed", "charge", "charge", 900, 56, obj({"id": "ch_seed", "object": "charge", "customer": None})),
        txn("txn_po", "payout", "payout", -844, 0, obj({"id": "po_1", "object": "payout"})),
    ]
    client = LedgerWithCharges(txns, {"cus_now": [customer_charge("ch_now", "cus_now", "txn_now")]})
    client.clock_customers = {"cus_now"}  # the year was played on a test clock
    client.invoices_by_customer["cus_now"] = [obj({
        "id": "in_1", "created": sim,
        "payments": {"data": [{"payment": {"type": "payment_intent", "payment_intent": "pi_ch_now"}}]},
    })]

    rows = {r.txn_id: r for r in StripeGateway(client=client).list_balance_transactions(exclude_customers=set())}

    assert set(rows) == {"txn_now", "txn_seed", "txn_po"}
    assert rows["txn_now"].created == sim
    assert rows["txn_seed"].created == 1793750400  # not tied to a clock: keeps its real date


def test_a_failed_charge_has_no_balance_transaction_and_is_left_out():
    client = ledger_client()
    failed = obj({"id": "ch_failed", "object": "charge", "customer": "cus_visitor", "balance_transaction": None})
    client.charges_by_customer["cus_visitor"].append(failed)

    rows = StripeGateway(client=client).list_balance_transactions(only_customers={"cus_visitor"})

    assert ids(rows) == {"txn_mine"}


def test_safeplate_shows_only_its_newest_year_not_older_years_or_visitors_clocks():
    txns, charges, clocks, by_clock = [], {}, [], {}
    for i, (name, created) in enumerate([
        ("Money Map run old Priya", 1), ("Money Map run new Priya", 2), ("Money Map run v1@mm_x Priya", 3),
    ]):
        cus = f"cus_{i}"
        txns.append(txn(f"txn_{i}", "charge", "charge", 900, 56, obj({"id": f"ch_{i}", "object": "charge", "customer": cus})))
        charges[cus] = [customer_charge(f"ch_{i}", cus, f"txn_{i}")]
        clocks.append(obj({"id": f"clk_{i}", "name": name, "created": created}))
        by_clock[f"clk_{i}"] = cus
    client = LedgerWithCharges(txns, charges)
    client.v1.customers.list = lambda params=None: ledger_paged(
        [obj({"id": by_clock[params["test_clock"]]})] if (params or {}).get("test_clock") else [])
    client.v1.test_helpers = SimpleNamespace(test_clocks=SimpleNamespace(list=lambda params=None: ledger_paged(clocks)))

    rows = StripeGateway(client=client).list_balance_transactions(exclude_customers=set())

    assert ids(rows) == {"txn_1"}  # the old year's and the visitor's clocks are not SafePlate's
