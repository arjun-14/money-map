"""The time machine over HTTP: one visitor, their first customer, and the year that continues it."""

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from tests.conftest import WEBHOOK_SECRET
from tests.test_apps import A, create
from tests.test_apps_scoping import as_visitor
from tests.test_first_customer import api, pay, saved, subscribe  # noqa: F401 - `api` is a fixture
from tests.test_first_year import DEC_14, at, fail_once


def paid(api, stripe_fake, interval="month", n=1):
    """A visitor with an app who has paid their first dollar."""
    if n == 1:
        stripe_fake.clock_time = DEC_14
        create(api, A, name="TaskTide")
    subscribe(api, A, interval)
    pay(api, stripe_fake, f"cs_test_{n}", f"evt_{n}")


def year(events=(), name="Priya", interval="month") -> dict:
    return {"lanes": [{"name": name, "interval": interval, "events": list(events)}]}


def start(api, body=None):
    return as_visitor(api, A, "post", "/time-machine/runs", json=body or year())


def latest(api):
    return as_visitor(api, A, "get", "/time-machine/runs/latest")


def first_customer(api):
    return as_visitor(api, A, "get", "/time-machine/first-customer")


def test_there_is_no_first_customer_before_a_payment(api, stripe_fake):
    create(api, A, name="TaskTide")

    assert first_customer(api).status_code == 404
    refused = start(api)
    assert refused.status_code == 409
    assert "first dollar" in refused.json()["detail"]


def test_the_first_customer_comes_with_their_checkout_payment_and_twelve_period_dates(api, stripe_fake):
    paid(api, stripe_fake)

    body = first_customer(api).json()

    assert body == {
        "name": "Priya", "interval": "month", "amount": 900, "fee": 56, "net": 844, "currency": "usd",
        "periods": [DEC_14] + [at(2027, m, 14, 15, 32) for m in range(1, 12)],
    }


@pytest.mark.parametrize("typed, shown", [(None, "First customer"), ("A" * 45, "A" * 30)])
def test_the_name_typed_at_checkout_always_fits_a_lane(api, stripe_fake, typed, shown):
    paid(api, stripe_fake)
    api.app.state.con.execute("UPDATE payments SET customer_name = ?", [typed])

    assert first_customer(api).json()["name"] == shown
    assert start(api).status_code == 200


def test_play_runs_the_first_customers_year_without_making_anything_in_stripe(api, stripe_fake):
    paid(api, stripe_fake)

    assert start(api, year(name="Someone else")).status_code == 200

    run = latest(api).json()
    assert run["status"] == "done"
    assert [l["name"] for l in run["lanes"]] == ["Priya"]  # who paid is not the browser's to say
    assert run["totals"]["charged"] == 12 * 900
    assert run["periods"][1] == at(2027, 1, 14, 15, 32)
    assert stripe_fake.run_sessions == [] and stripe_fake.deleted_runs == []


def test_what_they_pay_decides_which_events_they_can_hold(api, stripe_fake):
    paid(api, stripe_fake, "year")

    refused = start(api, year([{"month": 3, "type": "fail"}], interval="month"))

    assert refused.status_code == 422
    assert stripe_fake.advances == []


def test_a_visitor_plays_exactly_one_lane_and_safeplate_still_plays_three(api, stripe_fake):
    paid(api, stripe_fake)
    three = {"lanes": year()["lanes"] * 3}

    assert start(api, three).status_code == 422
    assert api.post("/time-machine/runs", json=year()).status_code == 422


def test_playing_a_finished_year_again_hands_it_back_without_touching_stripe(db_path, stripe_fake):
    app = create_app(stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://x",
                     run_executor=lambda job: job(), now=lambda: stripe_fake.clock_time, runs_per_hour=1)
    client = TestClient(app)
    paid(client, stripe_fake)
    played = start(client).json()
    moves = list(stripe_fake.advances)
    stripe_fake.run_customers = None  # any further Stripe read would now crash

    again = start(client, year([{"month": 3, "type": "cancel"}]))

    assert again.json() == played  # and the one run this hour is not asked for twice
    assert stripe_fake.advances == moves
    assert latest(client).json()["lanes"][0]["events"] == []
    app.state.con.close()


def test_play_after_a_failure_resumes_the_same_year_with_its_own_events(api, stripe_fake):
    paid(api, stripe_fake)
    fail_once(stripe_fake, "advance_run_clock", 5)
    stopped = start(api, year([{"month": 8, "type": "cancel"}])).json()["run_id"]
    assert latest(api).json()["status"] == "failed"

    resumed = start(api).json()["run_id"]

    assert resumed == stopped
    run = latest(api).json()
    assert run["status"] == "done" and run["error"] is None
    assert [m["status"] for m in run["lanes"][0]["months"]] == ["paid"] * 9 + ["cancelled"] * 3


def test_a_year_cut_short_by_a_restart_can_be_resumed(db_path, stripe_fake):
    def server(executor):
        return TestClient(create_app(stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET,
                                     web_url="http://x", run_executor=executor, now=lambda: stripe_fake.clock_time))

    before = server(lambda job: None)  # the year is queued and the server dies
    paid(before, stripe_fake)
    stopped = start(before).json()["run_id"]
    assert start(before).status_code == 409

    after = server(lambda job: job())
    assert latest(after).json()["status"] == "stalled"

    assert start(after).json()["run_id"] == stopped
    assert latest(after).json()["status"] == "done"


def test_paying_again_leaves_the_old_year_behind(api, stripe_fake):
    paid(api, stripe_fake)
    old = start(api).json()["run_id"]
    stripe_fake.clock_time += 60
    paid(api, stripe_fake, n=2)

    assert latest(api).status_code == 404
    assert as_visitor(api, A, "get", f"/time-machine/runs/{old}").status_code == 404
    assert start(api).json()["run_id"] != old
    assert stripe_fake.advances[-1][0] == "clock_first_2"


def test_founder_metrics_and_the_playground_read_the_first_customers_year(api, stripe_fake):
    paid(api, stripe_fake)

    start(api)

    metrics = as_visitor(api, A, "get", "/metrics").json()
    assert metrics["customers"] == 1
    assert [m["month"] for m in metrics["months"]] == ["2026-12"] + [f"2027-{m:02}" for m in range(1, 12)]
    assert sum(m["charged"] for m in metrics["months"]) == 12 * 900
    assert len(as_visitor(api, A, "get", "/playground").json()["customers"]) == 1


@pytest.mark.parametrize("typed", ["Mona Month", None])
def test_the_upgrade_demo_is_named_for_the_first_customer(api, stripe_fake, typed):
    from dataclasses import replace

    stripe_fake.clock_time = DEC_14
    create(api, A, name="TaskTide")
    subscribe(api, A)
    stripe_fake.pay("cs_test_1")
    stripe_fake.payments["cs_test_1"] = replace(stripe_fake.payments["cs_test_1"], customer_name=typed)
    assert api.get("/payments/by-session/cs_test_1").status_code == 200

    upgrade = as_visitor(api, A, "post", "/upgrades").json()

    assert upgrade["customer_name"] == (typed or "First customer")


def test_before_anyone_has_paid_the_upgrade_demo_uses_its_stand_in(api, stripe_fake):
    create(api, A, name="TaskTide")

    assert as_visitor(api, A, "post", "/upgrades").json()["customer_name"] == "Priya"
