"""Scenario runs: the visitor builds a year, presses Play, and reads back what Stripe did."""

import time

import pytest

from tests.conftest import create_my_app, lane, pay_first_month, visitor_client

NOV_1_2027 = 1825027200
HOUR = 3600
MAR, AUG = 4, 8  # period 0 is December 2026, the checkout month


def three(priya: list[dict] | None = None, marco: list[dict] | None = None, lena: list[dict] | None = None) -> dict:
    """The first customer pays monthly; Marco (yearly) and Lena (monthly) join the same day."""
    return {"lanes": [lane("Priya", "month", priya), lane("Marco", "year", marco), lane("Lena", "month", lena)]}


def play(client, scenario: dict) -> dict:
    started = client.post("/time-machine/runs", json=scenario)
    assert started.status_code == 200, started.text
    return client.get(f"/time-machine/runs/{started.json()['run_id']}").json()


def by_name(run: dict, name: str) -> dict:
    return next(l for l in run["lanes"] if l["name"] == name)


def test_a_plain_year_bills_a_monthly_customer_twelve_times_and_a_yearly_customer_once(visitor):
    run = play(visitor, three())

    assert run["status"] == "done", run["error"]
    priya, marco = by_name(run, "Priya"), by_name(run, "Marco")
    assert [m["status"] for m in priya["months"]] == ["paid"] * 12
    assert [m["amount"] for m in priya["months"]] == [900] * 12
    assert marco["months"][0]["status"] == "paid"
    assert marco["months"][0]["amount"] == 9000
    assert [m["status"] for m in marco["months"][1:]] == ["covered"] * 11
    assert run["sandbox_time"] == NOV_1_2027 + HOUR


def test_one_lane_failing_and_another_recovering_in_the_same_month_each_end_in_their_own_state(visitor):
    run = play(visitor, three(priya=[{"month": MAR, "type": "recover"}], lena=[{"month": MAR, "type": "fail"}]))

    priya, lena = by_name(run, "Priya"), by_name(run, "Lena")
    assert [m["status"] for m in priya["months"]] == ["paid"] * 12
    assert priya["months"][MAR]["attempts"] == 2
    assert lena["months"][MAR]["status"] == "failed"
    assert [m["status"] for m in lena["months"][MAR + 1:]] == ["cancelled"] * 7


def test_totals_add_up_only_what_was_actually_charged(visitor):
    # Worked by hand: $9 costs 26c + 30c = 56c in fees; $90 costs 261c + 30c = 291c.
    # Priya and Lena: 12 x $9 = $108, 12 x 56c = $6.72. Marco: $90, $2.91.
    run = play(visitor, three())

    assert run["totals"] == {"charged": 30600, "fees": 1635, "keep": 28965, "currency": "usd"}
    assert run["by_customer"] == [
        {"name": "Priya", "plan": "month", "charged": 10800, "fees": 672, "keep": 10128},
        {"name": "Marco", "plan": "year", "charged": 9000, "fees": 291, "keep": 8709},
        {"name": "Lena", "plan": "month", "charged": 10800, "fees": 672, "keep": 10128},
    ]


def test_a_declined_renewal_adds_nothing_to_the_totals(visitor):
    # Lena pays periods 0..7 only (8 x $9 = $72, 8 x 56c = $4.48) before her card is declined.
    run = play(visitor, three(lena=[{"month": AUG, "type": "fail"}]))

    lena = next(c for c in run["by_customer"] if c["name"] == "Lena")
    assert lena == {"name": "Lena", "plan": "month", "charged": 7200, "fees": 448, "keep": 6752}


def with_lena(events: list[dict], interval: str = "month") -> dict:
    return {"lanes": [lane("Priya"), lane("Marco", "year"), lane("Lena", interval, events)]}


@pytest.mark.parametrize("scenario", [
    with_lena([], interval="weekly"),
    with_lena([{"month": 0, "type": "fail"}]),
    with_lena([{"month": 12, "type": "leave"}]),
    with_lena([{"month": 3, "type": "refund"}]),
    with_lena([{"month": 3, "type": "fail"}, {"month": 3, "type": "leave"}]),
    with_lena([{"month": 3, "type": "fail"}], interval="year"),
    with_lena([{"month": 3, "type": "recover"}], interval="year"),
    {"lanes": []},
    {},
], ids=["bad interval", "month 0", "month 12", "unknown event", "two events one cell", "fail on yearly",
        "recover on yearly", "no lanes", "no body"])
def test_an_invalid_scenario_is_rejected_before_anything_is_made_in_stripe(visitor, stripe_fake, scenario):
    response = visitor.post("/time-machine/runs", json=scenario)

    assert response.status_code == 422
    assert stripe_fake.lane_sessions == [] and stripe_fake.advances == []


def test_latest_run_replays_the_saved_year_without_calling_stripe(visitor, stripe_fake):
    played = play(visitor, three())
    stripe_fake.run_customers = None  # any further Stripe read would now crash

    latest = visitor.get("/time-machine/runs/latest")

    assert latest.status_code == 200
    assert latest.json() == played


def test_latest_run_is_not_found_before_anything_was_played(visitor):
    assert visitor.get("/time-machine/runs/latest").status_code == 404


def test_a_stripe_error_ends_the_run_as_failed_with_the_reason(visitor, stripe_fake):
    def boom(clock_id, frozen_time):
        raise RuntimeError("Stripe is down")

    stripe_fake.advance_run_clock = boom

    run = play(visitor, three())

    assert run["status"] == "failed"
    assert "Stripe is down" in run["error"]
    assert len(by_name(run, "Priya")["months"]) == 1  # period 0 was saved before the failure


def test_the_page_can_poll_while_a_run_is_being_played_in_its_own_thread(db_path, stripe_fake):
    real_advance = stripe_fake.advance_run_clock
    stripe_fake.advance_run_clock = lambda clock_id, t: (time.sleep(0.01), real_advance(clock_id, t))
    # No executor given: the app plays the year in a real background thread, as in production.
    client = visitor_client(db_path, stripe_fake, run_executor=None)
    pay_first_month(client, stripe_fake, create_my_app(client))
    run_id = client.post("/time-machine/runs", json=three()).json()["run_id"]

    statuses = []
    deadline = time.time() + 10
    while time.time() < deadline:
        poll = client.get(f"/time-machine/runs/{run_id}")
        statuses.append(poll.status_code)
        statuses.append(client.get("/time-machine/runs/latest").status_code)
        if poll.status_code == 200 and poll.json()["status"] != "running":
            break

    assert set(statuses) == {200}
    assert poll.json()["status"] == "done"
