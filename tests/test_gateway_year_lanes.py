"""The real gateway's side of the added customers: their clock, their later subscription, and patience."""

from datetime import datetime, timezone
from types import SimpleNamespace

import pytest
import stripe

from api.gateway import StripeGateway
from tests.test_first_year import at
from tests.test_gateway_first_year import obj, recording

SESSION = "mm_" + "a" * 22


def test_an_added_customer_gets_a_clock_at_the_checkout_time_that_cleanup_can_find():
    calls = []
    gateway = StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(create=recording(calls, "clock", {"id": "clock_1"}))),
        customers=SimpleNamespace(create=recording(calls, "customer", {"id": "cus_1"})),
    )))

    made = gateway.create_lane_customer("run1", "Mona van Month", SESSION, at(2026, 12, 14, 15, 32))

    assert made == ("clock_1", "cus_1")
    (_, clock), (_, customer) = calls
    assert clock == {"frozen_time": at(2026, 12, 14, 15, 32), "name": f"Money Map run run1@{SESSION} Mona van Month"}
    assert customer["test_clock"] == "clock_1"
    assert customer["email"] == "mona.van.month@example.com"
    assert customer["invoice_settings"] == {"default_payment_method": "pm_card_visa"}
    assert customer["metadata"] == {"session": SESSION}


def test_a_name_with_no_latin_letters_still_gets_an_email_stripe_accepts():
    calls = []
    gateway = StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(create=recording(calls, "clock", {"id": "clock_1"}))),
        customers=SimpleNamespace(create=recording(calls, "customer", {"id": "cus_1"})),
    )))

    gateway.create_lane_customer("run1", "李", SESSION, at(2026, 12, 14, 15, 32))

    (_, customer) = calls[1]
    assert (customer["name"], customer["email"]) == ("李", "customer@example.com")


def subscribing(calls):
    gateway = StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        subscriptions=SimpleNamespace(create=recording(calls, "subscription", {"id": "sub_1"})),
    )))
    gateway._price_id = lambda interval, session=None: f"price_{interval}"
    return gateway


@pytest.mark.parametrize("interval, anchor, starts_at", [
    ("month", at(2026, 12, 14, 15, 32), at(2027, 4, 14, 15, 32)),  # the month has the day
    ("month", at(2026, 12, 31, 15, 32), at(2027, 3, 31, 15, 32)),
    ("year", at(2026, 12, 31, 15, 32), at(2027, 2, 28, 15, 32)),  # nothing renews inside the year
])
def test_a_joining_customer_simply_subscribes(interval, anchor, starts_at):
    calls = []

    assert subscribing(calls).subscribe_lane("cus_1", interval, SESSION, anchor, starts_at) == "sub_1"

    assert calls == [("subscription", {
        "customer": "cus_1", "items": [{"price": f"price_{interval}"}], "metadata": {"session": SESSION},
    })]


def test_joining_in_a_month_without_the_checkout_day_still_renews_on_that_day_afterwards():
    calls = []

    subscribing(calls).subscribe_lane("cus_1", "month", SESSION, at(2027, 1, 31, 15, 32), at(2027, 2, 28, 15, 32))

    assert calls[0][1]["billing_cycle_anchor_config"] == {"day_of_month": 31, "hour": 15, "minute": 32, "second": 0}


@pytest.mark.parametrize("subscriptions, expected", [([], ("none", None)), ([{"id": "sub_1", "status": "active"}], ("active", "sub_1"))])
def test_a_lane_reading_says_which_subscription_the_customer_has_if_any(subscriptions, expected):
    gateway = StripeGateway(client=SimpleNamespace(v1=SimpleNamespace(
        subscriptions=SimpleNamespace(list=lambda params: SimpleNamespace(data=[obj(s) for s in subscriptions])),
        invoices=SimpleNamespace(list=lambda params: SimpleNamespace(data=[])),
    )))

    reading = gateway.read_run_lane("cus_1")

    assert (reading.subscription_status, reading.subscription_id) == expected


def answering(monkeypatch, *codes):
    """The real client, with only the network replaced. Returns the requests it made."""
    answers, made = list(codes), []

    def request(self, method, url, headers, post_data=None):
        made.append(headers.get("Idempotency-Key"))
        code = answers.pop(0)
        body = '{"id": "clock_1", "object": "test_helpers.test_clock", "status": "ready"}' if code == 200 else (
            '{"error": {"type": "invalid_request_error", "code": "rate_limit", "message": "Too many requests"}}'
        )
        return body, code, {}

    monkeypatch.setattr(stripe.RequestsClient, "request", request)
    monkeypatch.setattr("time.sleep", lambda seconds: None)
    return made


def test_a_rate_limited_call_is_waited_out_instead_of_ending_the_year(monkeypatch):
    made = answering(monkeypatch, 429, 429, 429, 200)

    assert StripeGateway("rk_test_unused").run_clock_ready("clock_1") is True
    assert len(made) == 4


def test_a_retried_write_keeps_its_idempotency_key_so_nothing_is_made_twice(monkeypatch):
    made = answering(monkeypatch, 429, 200)

    StripeGateway("rk_test_unused").advance_run_clock("clock_1", 123)

    assert made[0] is not None and made[0] == made[1]


def test_a_limit_that_never_lifts_is_still_an_error(monkeypatch):
    answering(monkeypatch, *[429] * 20)

    with pytest.raises(stripe.RateLimitError):
        StripeGateway("rk_test_unused").run_clock_ready("clock_1")
