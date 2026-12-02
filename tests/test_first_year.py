"""The first customer's year: twelve billing periods from the checkout time, played on their own clock."""

from datetime import datetime, timezone

import pytest

from api.db import connect
from api.first_customer import FirstCustomer
from api.runs import RunStore, period_start, play_first_year
from tests.test_apps import A


def at(year, month, day, hour=0, minute=0) -> int:
    return int(datetime(year, month, day, hour, minute, tzinfo=timezone.utc).timestamp())


DEC_14 = at(2026, 12, 14, 15, 32)  # the checkout time


def test_a_period_starts_on_the_checkout_day_and_time_of_each_later_month():
    assert period_start(DEC_14, 0) == DEC_14
    assert period_start(DEC_14, 1) == at(2027, 1, 14, 15, 32)
    assert period_start(DEC_14, 11) == at(2027, 11, 14, 15, 32)


@pytest.mark.parametrize("n, expected", [(1, at(2027, 2, 28)), (2, at(2027, 3, 31)), (3, at(2027, 4, 30)), (14, at(2028, 3, 31))])
def test_a_day_a_month_does_not_have_becomes_its_last_day_without_drifting(n, expected):
    assert period_start(at(2027, 1, 31), n) == expected


def first_payer(stripe_fake, db_path, interval="month", events=()):
    """A visitor who has paid, and the year they are about to play."""
    stripe_fake.clock_time = DEC_14
    stripe_fake.create_app(A, "TaskTide", 900, True)
    price = next(p.price_id for p in stripe_fake.list_plans(A).plans if p.interval == interval)
    customer = stripe_fake.create_first_customer(A, DEC_14)
    stripe_fake.create_checkout_session(price, "http://ok", "http://no", session=A, customer=customer)
    stripe_fake.pay("cs_test_1")
    first = FirstCustomer(A, customer, "clock_first_1", "sub_first_1", DEC_14)
    store = RunStore(connect(db_path))
    scenario = {"lanes": [{"name": "Priya", "interval": interval, "events": list(events)}]}
    store.create("run1", scenario, A, first.customer_id)
    return first, store, scenario


def play(stripe_fake, store, scenario, first) -> dict:
    play_first_year(stripe_fake, store, "run1", scenario, first, sleep=lambda _: None)
    return store.get("run1")


def test_a_monthly_first_customer_gets_the_checkout_invoice_and_eleven_renewals_on_their_day(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done"
    (lane,) = run["lanes"]
    assert [m["status"] for m in lane["months"]] == ["paid"] * 12
    billed = [i.billed_at for i in stripe_fake.run_customers[first.customer_id].invoices]
    assert billed == [DEC_14] + [at(2027, m, 14, 15, 32) for m in range(1, 12)]
    # Worked by hand: 12 x $9 = $108, 12 x 56c = $6.72.
    assert run["totals"] == {"charged": 10800, "fees": 672, "refunds": 0, "keep": 10128, "currency": "usd"}


def test_the_clock_stops_an_hour_after_each_billing_day_and_nothing_new_is_created(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)

    run = play(stripe_fake, store, scenario, first)

    assert [t for _, t in stripe_fake.advances] == [at(2027, m, 14, 16, 32) for m in range(1, 12)]
    assert run["sandbox_time"] == at(2027, 11, 14, 16, 32)
    assert list(stripe_fake.run_customers) == [first.customer_id]
    assert stripe_fake.run_sessions == []  # no run clocks, so no second charge


def test_a_yearly_first_customer_has_only_the_checkout_invoice(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path, "year")

    run = play(stripe_fake, store, scenario, first)

    months = run["lanes"][0]["months"]
    assert [m["status"] for m in months] == ["paid"] + ["covered"] * 11
    assert run["totals"]["charged"] == 9000


def months_of(run) -> list[dict]:
    return run["lanes"][0]["months"]


def test_card_fails_declines_that_periods_renewal_and_stripe_then_cancels(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path, events=[{"month": 8, "type": "fail"}])

    run = play(stripe_fake, store, scenario, first)

    assert [m["status"] for m in months_of(run)] == ["paid"] * 8 + ["failed"] + ["cancelled"] * 3


def test_a_recover_event_is_paid_by_the_retry_and_later_periods_bill_normally(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path, events=[{"month": 4, "type": "recover"}])

    run = play(stripe_fake, store, scenario, first)

    assert [m["status"] for m in months_of(run)] == ["paid"] * 12
    assert [m["attempts"] for m in months_of(run)] == [1] * 4 + [2] + [1] * 7


@pytest.mark.parametrize("interval, before", [("month", "paid"), ("year", "covered")])
def test_cancel_lands_after_that_periods_renewal(stripe_fake, db_path, interval, before):
    first, store, scenario = first_payer(stripe_fake, db_path, interval, [{"month": 10, "type": "cancel"}])

    run = play(stripe_fake, store, scenario, first)

    assert [m["status"] for m in months_of(run)] == ["paid"] + [before] * 10 + ["cancelled"]


def fail_once(stripe_fake, method: str, on_call: int):
    """Make one Stripe call fail the n-th time it is made; every other call works."""
    real, calls = getattr(stripe_fake, method), []

    def flaky(*args, **kwargs):
        calls.append(args)
        if len(calls) == on_call:
            raise RuntimeError("Stripe is down")
        return real(*args, **kwargs)

    setattr(stripe_fake, method, flaky)


@pytest.mark.parametrize("method, on_call", [
    ("advance_run_clock", 5),  # the clock never moved
    ("read_run_lane", 6),  # the clock moved, the period was never saved
])
def test_a_year_that_stopped_part_way_picks_up_where_the_clock_is(stripe_fake, db_path, method, on_call):
    first, store, scenario = first_payer(stripe_fake, db_path)
    fail_once(stripe_fake, method, on_call)
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done"
    assert [m["status"] for m in months_of(run)] == ["paid"] * 12
    assert [t for _, t in stripe_fake.advances] == [at(2027, m, 14, 16, 32) for m in range(1, 12)]


def test_a_recovery_cut_short_before_the_good_card_is_finished_on_resume(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path, events=[{"month": 4, "type": "recover"}])
    fail_once(stripe_fake, "apply_good_card", 1)
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done"
    assert [m["status"] for m in months_of(run)] == ["paid"] * 12
    assert months_of(run)[4]["attempts"] == 2


def test_a_cancel_cut_short_is_made_on_resume_and_never_twice(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path, events=[{"month": 3, "type": "cancel"}])
    fail_once(stripe_fake, "cancel_subscription", 1)
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"
    fail_once(stripe_fake, "advance_run_clock", 2)  # stops again, now with the subscription cancelled
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"
    cancelled_again = []
    stripe_fake.cancel_subscription = cancelled_again.append

    run = play(stripe_fake, store, scenario, first)

    assert [m["status"] for m in months_of(run)] == ["paid"] * 4 + ["cancelled"] * 8
    assert cancelled_again == []


def test_a_clock_still_moving_from_before_is_waited_for_before_it_is_asked_to_move(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    answers = [False, False]  # the server restarted while Stripe was still advancing
    stripe_fake.run_clock_ready = lambda clock_id: answers.pop(0) if answers else True
    real = stripe_fake.advance_run_clock
    stripe_fake.advance_run_clock = lambda *a: (pytest.fail("moved a busy clock") if answers else None, real(*a))

    assert play(stripe_fake, store, scenario, first)["status"] == "done"
