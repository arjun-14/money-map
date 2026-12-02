"""The real gateway's first customer: made on a test clock before Checkout, and found again from Stripe."""

from types import SimpleNamespace

import pytest
import stripe
from stripe import StripeObject

from api.gateway import FirstClock, StripeGateway

A = "mm_" + "a" * 22
B = "mm_" + "b" * 22


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


class Stripe:
    def __init__(self):
        self.calls: list[tuple[str, dict]] = []
        self.v1 = SimpleNamespace(
            test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(create=self._create("clock", "clock_1"))),
            customers=SimpleNamespace(create=self._create("customer", "cus_1")),
            checkout=SimpleNamespace(sessions=SimpleNamespace(create=self._create("checkout", "cs_1"))),
        )

    def _create(self, what, new_id):
        def create(params):
            self.calls.append((what, params))
            return obj({"id": new_id, "url": "https://checkout.stripe.test/x"})

        return create


def test_a_first_customer_is_made_on_a_new_clock_with_no_email_so_checkout_asks_for_it():
    client = Stripe()

    assert StripeGateway(client=client).create_first_customer(A, 1_796_226_736) == "cus_1"

    assert client.calls == [
        ("clock", {"frozen_time": 1_796_226_736, "name": "Money Map first mm_aaaaaaaaaaaaaaaaaaaaaa"}),
        ("customer", {"test_clock": "clock_1", "metadata": {"session": A}}),
    ]


def test_checkout_is_opened_for_that_customer_and_copies_the_typed_name_to_them():
    client = Stripe()

    StripeGateway(client=client).create_checkout_session("price_1", "http://ok", "http://no", session=A, customer="cus_1")

    (_, params), = client.calls
    assert params["customer"] == "cus_1"
    assert params["customer_update"] == {"name": "auto"}


def test_safeplates_checkout_names_no_customer():
    client = Stripe()

    StripeGateway(client=client).create_checkout_session("price_1", "http://ok", "http://no")

    (_, params), = client.calls
    assert "customer" not in params and "customer_update" not in params


def customer_on(clock_name, **extra):
    clock = None if clock_name is None else {"id": "clock_1", "name": clock_name, "created": 1_796_226_737,
                                             "frozen_time": 1_798_908_836}  # moved on a month since
    return obj({"id": "cus_1", "created": 1_796_226_736, "test_clock": clock, **extra})


def retrieving(answer):
    def retrieve(customer_id, params=None):
        assert params == {"expand": ["test_clock"]}
        if isinstance(answer, Exception):
            raise answer
        return answer

    return StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(customers=SimpleNamespace(retrieve=retrieve))))


def test_a_first_customers_clock_is_read_from_stripe_and_its_anchor_stays_put_when_the_clock_moves():
    found = retrieving(customer_on(f"Money Map first {A}")).read_first_customer("cus_1")

    assert found == FirstClock(clock_id="clock_1", created=1_796_226_737, anchor=1_796_226_736)


@pytest.mark.parametrize("answer", [
    obj({"id": "cus_1", "deleted": True}),
    stripe.InvalidRequestError("No such customer", param="id", code="resource_missing"),
    customer_on(None),
    customer_on(f"Money Map run r1@{A} Priya"),
], ids=["deleted", "unknown", "not on a clock", "a time machine lane"])
def test_anyone_else_is_not_a_first_customer(answer):
    assert retrieving(answer).read_first_customer("cus_1") is None


def clock(clock_id, name, created=0):
    return obj({"id": clock_id, "name": name, "created": created})


def with_clocks(clocks):
    """Stripe hands back 100 at a time; only paging through sees the rest."""
    deleted = []
    listing = SimpleNamespace(data=clocks[:100], auto_paging_iter=lambda: iter(clocks))
    client = SimpleNamespace(v1=SimpleNamespace(test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(
        list=lambda params=None: listing, delete=deleted.append,
    ))))
    return StripeGateway(client=client), deleted


def test_only_this_visitors_earlier_first_clocks_are_deleted():
    gateway, deleted = with_clocks([
        clock("clk_abandoned", f"Money Map first {A}", 100),
        clock("clk_replaced", f"Money Map first {A}", 200),
        clock("clk_kept", f"Money Map first {A}", 300),
        clock("clk_newer_tab", f"Money Map first {A}", 400),
        clock("clk_theirs", f"Money Map first {B}", 100),
        clock("clk_run", f"Money Map run r1@{A} Priya", 100),
    ])

    gateway.delete_older_first_clocks(A, "clk_kept")

    assert deleted == ["clk_abandoned", "clk_replaced"]


def test_run_and_upgrade_clocks_past_the_first_hundred_are_still_deleted():
    others = [clock(f"clk_{n}", f"Money Map first {B}") for n in range(100)]
    gateway, deleted = with_clocks(others + [
        clock("clk_run", f"Money Map run r1@{A} Priya"), clock("clk_up", f"Money Map upgrade u1 {A}"),
    ])

    gateway.delete_run_clocks("r1")
    gateway.delete_upgrade_clocks(A)

    assert deleted == ["clk_run", "clk_up"]
