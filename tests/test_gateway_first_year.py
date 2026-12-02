"""The real gateway's side of the first customer's year."""

from types import SimpleNamespace

import pytest
from stripe import StripeObject

from api.gateway import StripeGateway


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def recording(calls: list, what: str, answer: dict):
    def call(*args, params=None):
        calls.append((what, *args, params))
        return obj(answer)

    return call


def card_stripe(calls: list):
    return StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        payment_methods=SimpleNamespace(attach=recording(calls, "attach", {"id": "pm_new"})),
        customers=SimpleNamespace(update=recording(calls, "customer", {"id": "cus_1"})),
        subscriptions=SimpleNamespace(update=recording(calls, "subscription", {"id": "sub_1"})),
    )))


@pytest.mark.parametrize("method, card", [
    ("apply_card_fail", "pm_card_chargeCustomerFail"), ("apply_good_card", "pm_card_visa"),
])
def test_a_card_checkout_saved_on_the_subscription_is_changed_there(method, card):
    calls = []

    getattr(card_stripe(calls), method)("cus_1", subscription_id="sub_1")

    assert calls == [
        ("attach", card, {"customer": "cus_1"}),
        ("subscription", "sub_1", {"default_payment_method": "pm_new"}),
    ]


def clock_stripe(**clock):
    clocks = SimpleNamespace(retrieve=lambda clock_id: obj({"id": clock_id, **clock}))
    return StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(test_helpers=SimpleNamespace(test_clocks=clocks))))


def test_the_clocks_own_time_is_read_from_stripe():
    assert clock_stripe(frozen_time=1_796_226_736, status="ready").run_clock_time("clock_1") == 1_796_226_736


def test_a_clock_stripe_could_not_advance_is_an_error_not_an_endless_wait():
    with pytest.raises(RuntimeError, match="could not advance"):
        clock_stripe(status="internal_failure").run_clock_ready("clock_1")


def test_one_clocks_subscriptions_and_invoices_are_read_for_the_metrics():
    price = {"unit_amount": 900, "recurring": {"interval": "month"}}
    sub = {"id": "sub_1", "status": "active", "currency": "usd", "start_date": 100, "canceled_at": None,
           "items": {"object": "list", "data": [{"price": price, "quantity": 1}]}}

    def page(*rows):
        return lambda params=None: SimpleNamespace(data=[obj(r) for r in rows])

    client = SimpleNamespace(v1=SimpleNamespace(
        test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(
            retrieve=lambda clock_id: obj({"id": clock_id, "frozen_time": 500}))),
        customers=SimpleNamespace(list=page({"id": "cus_1", "name": "Priya"})),
        subscriptions=SimpleNamespace(list=page(sub)),
        invoices=SimpleNamespace(list=page()),
    ))

    metrics = StripeGateway(client=client).read_clock_metrics(["clock_1"])

    (found,) = metrics.subscriptions
    assert (found.customer_name, found.amount, found.started_at, found.clock_time) == ("Priya", 900, 100, 500)


@pytest.mark.parametrize("name, email", [("Mona van Month", "mona.van.month@example.com"), ("李", "customer@example.com")])
def test_the_upgrade_customer_takes_the_given_name_with_an_email_stripe_accepts(name, email):
    calls = []
    sub = {"id": "sub_1", "items": {"object": "list", "data": [{"id": "si_1"}]}}
    gateway = StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(create=recording(calls, "clock", {"id": "clock_1"}))),
        customers=SimpleNamespace(create=recording(calls, "customer", {"id": "cus_1"})),
        subscriptions=SimpleNamespace(create=recording(calls, "subscription", sub)),
    )))
    gateway._price_id = lambda interval, session=None: "price_1"

    setup = gateway.create_upgrade_customer("abc", name=name)

    customer = next(params for what, params in calls if what == "customer")
    assert (setup.customer_name, customer["name"], customer["email"]) == (name, name, email)
