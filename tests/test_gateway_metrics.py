"""StripeGateway.read_run_metrics reads subscriptions and invoices from Stripe's real object shapes."""

from types import SimpleNamespace

from stripe import StripeObject

from api.gateway import MetricInvoice, MetricInvoiceLine, MetricSubscription, StripeGateway


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def paged(items):
    return SimpleNamespace(auto_paging_iter=lambda: iter(items), data=list(items))


def clock(clock_id, name, created, frozen=1827619200):
    return obj({"id": clock_id, "object": "test_helpers.test_clock", "name": name, "created": created, "frozen_time": frozen})


def subscription(sub_id, interval, amount, canceled_at=None, status="active"):
    return obj({
        "id": sub_id, "object": "subscription", "status": status, "currency": "usd", "start_date": 1796083200,
        "canceled_at": canceled_at,
        "items": {"data": [{"quantity": 1, "price": {"unit_amount": amount, "recurring": {"interval": interval}}}]},
    })


def invoice(inv_id, status, total, paid, attempts, created, lines):
    return obj({
        "id": inv_id, "object": "invoice", "status": status, "total": total, "amount_paid": paid, "currency": "usd",
        "created": created, "attempt_count": attempts,
        "lines": {"data": [{"id": f"il_{inv_id}_{i}", "amount": amount} for i, amount in enumerate(lines)]},
    })


class StubClient:
    def __init__(self):
        clocks = [
            clock("clk_old", "Money Map run aaaa Priya", created=100),
            clock("clk_new_1", "Money Map run bbbb Priya", created=200),
            clock("clk_new_2", "Money Map run bbbb Marco", created=201),
            clock("clk_other", "Somebody else's clock", created=300),
        ]
        customers = {
            "clk_old": [obj({"id": "cus_old", "name": "Old"})],
            "clk_new_1": [obj({"id": "cus_priya", "name": "Priya"})],
            "clk_new_2": [obj({"id": "cus_marco", "name": None})],
        }
        subs = {
            "cus_priya": [subscription("sub_priya", "month", 900, canceled_at=1800000000, status="canceled")],
            "cus_marco": [subscription("sub_marco", "year", 9000)],
        }
        invoices = {
            "cus_priya": [
                invoice("in_p1", "paid", 900, 900, 1, 1796083200, [900]),
                invoice("in_p2", "open", 900, 0, 1, 1798761600, [900]),
            ],
            "cus_marco": [invoice("in_m1", "paid", 9000, 9000, 1, 1796083200, [9000])],
        }
        self.v1 = SimpleNamespace(
            test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(list=lambda params=None: paged(clocks))),
            customers=SimpleNamespace(list=lambda params: paged(customers[params["test_clock"]])),
            subscriptions=SimpleNamespace(list=lambda params: paged(subs[params["customer"]])),
            invoices=SimpleNamespace(list=lambda params: paged(invoices[params["customer"]])),
            invoice_payments=SimpleNamespace(
                list=lambda params: paged([obj({"payment": {"payment_intent": f"pi_{params['invoice']}"}})])
            ),
            payment_intents=SimpleNamespace(retrieve=self._intent),
        )

    def _intent(self, intent_id, params=None):
        fee = {"pi_in_p1": 56, "pi_in_m1": 291}[intent_id]
        gross = {"pi_in_p1": 900, "pi_in_m1": 9000}[intent_id]
        return obj({"latest_charge": {"balance_transaction": {"fee": fee, "net": gross - fee}}})


def read():
    return StripeGateway(client=StubClient()).read_run_metrics()


def test_only_the_newest_runs_clocks_are_read():
    metrics = read()

    assert {s.customer_id for s in metrics.subscriptions} == {"cus_priya", "cus_marco"}


def test_a_subscription_keeps_its_plan_price_and_when_it_ended():
    subs = {s.subscription_id: s for s in read().subscriptions}

    assert subs["sub_priya"] == MetricSubscription(
        "sub_priya", "cus_priya", "Priya", "canceled", "month", 900, "usd", 1796083200, 1800000000, 1827619200,
    )
    assert subs["sub_marco"].interval == "year" and subs["sub_marco"].amount == 9000
    assert subs["sub_marco"].canceled_at is None
    assert subs["sub_marco"].customer_name == "cus_marco"  # a customer without a name falls back to its id


def test_a_paid_invoice_carries_the_fee_from_its_balance_transaction_and_an_unpaid_one_has_none():
    invoices = {i.invoice_id: i for i in read().invoices}

    assert invoices["in_p1"] == MetricInvoice("in_p1", "cus_priya", "paid", 900, 900, "usd", 1796083200, 1, 56, 844)
    assert invoices["in_m1"].fee == 291 and invoices["in_m1"].net == 8709
    assert (invoices["in_p2"].fee, invoices["in_p2"].net, invoices["in_p2"].amount_paid) == (0, 0, 0)


def test_every_invoice_line_is_kept_with_its_invoice():
    lines = read().lines

    assert MetricInvoiceLine("il_in_p1_0", "in_p1", 900, "usd") in lines
    assert len(lines) == 3


def test_with_no_run_clocks_there_is_nothing_to_read():
    client = StubClient()
    client.v1.test_helpers.test_clocks.list = lambda params=None: paged([clock("clk_x", "Not ours", 1)])

    metrics = StripeGateway(client=client).read_run_metrics()

    assert (metrics.subscriptions, metrics.invoices, metrics.lines) == ([], [], [])
