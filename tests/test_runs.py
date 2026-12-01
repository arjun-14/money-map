"""Scenario runs: the visitor builds a year, presses Play, and reads back what Stripe did."""

NOV_1_2027 = 1825027200
HOUR = 3600


def lane(name: str, interval: str, events: list[dict] | None = None) -> dict:
    return {"name": name, "interval": interval, "events": events or []}


def plain_year() -> dict:
    return {"lanes": [lane("Priya", "month"), lane("Marco", "year"), lane("Lena", "month")]}


def play(client, scenario: dict) -> dict:
    started = client.post("/time-machine/runs", json=scenario)
    assert started.status_code == 200, started.text
    return client.get(f"/time-machine/runs/{started.json()['run_id']}").json()


def by_name(run: dict, name: str) -> dict:
    return next(l for l in run["lanes"] if l["name"] == name)


def test_a_plain_year_bills_a_monthly_customer_twelve_times_and_a_yearly_customer_once(client):
    run = play(client, plain_year())

    assert run["status"] == "done"
    priya, marco = by_name(run, "Priya"), by_name(run, "Marco")
    assert [m["status"] for m in priya["months"]] == ["paid"] * 12
    assert [m["amount"] for m in priya["months"]] == [900] * 12
    assert marco["months"][0]["status"] == "paid"
    assert marco["months"][0]["amount"] == 9000
    assert [m["status"] for m in marco["months"][1:]] == ["covered"] * 11
    assert run["sandbox_time"] == NOV_1_2027 + HOUR


AUG = 8  # month 0 is December 2026, the signup month


def test_card_fails_event_declines_that_months_renewal_and_stripe_then_cancels(client):
    scenario = {"lanes": [
        lane("Priya", "month"), lane("Marco", "year"),
        lane("Lena", "month", [{"month": AUG, "type": "fail"}]),
    ]}

    run = play(client, scenario)

    lena = by_name(run, "Lena")
    assert [m["status"] for m in lena["months"][:AUG]] == ["paid"] * AUG
    declined = lena["months"][AUG]
    assert declined["status"] == "failed"
    assert declined["attempts"] == 1  # one attempt so far: Stripe retries about two days later
    assert declined["fee"] == 0
    assert [m["status"] for m in lena["months"][AUG + 1:]] == ["cancelled"] * 3
    assert [m["status"] for m in by_name(run, "Priya")["months"]] == ["paid"] * 12


def test_a_recover_event_is_accepted_on_a_monthly_lane(client):
    scenario = with_lena_events([{"month": 3, "type": "recover"}])

    assert client.post("/time-machine/runs", json=scenario).status_code == 200


def test_recover_event_declines_the_first_attempt_then_a_retry_pays_and_later_months_bill_normally(client):
    MAR = 4
    run = play(client, with_lena_events([{"month": MAR, "type": "recover"}]))

    lena = by_name(run, "Lena")
    assert [m["status"] for m in lena["months"]] == ["paid"] * 12
    assert [m["attempts"] for m in lena["months"]] == [1] * MAR + [2] + [1] * 7
    retried = lena["months"][MAR]
    assert retried["amount"] == 900 and retried["fee"] > 0 and retried["net"] == 900 - retried["fee"]


def test_totals_count_the_retried_charge_like_any_other_paid_month(client):
    run = play(client, with_lena_events([{"month": 4, "type": "recover"}]))

    # Priya 12 months + Lena 12 months at $9, Marco $90.
    assert run["totals"]["charged"] == 24 * 900 + 9000
    assert run["totals"]["fees"] == sum(m["fee"] for l in run["lanes"] for m in l["months"])
    assert run["totals"]["keep"] == run["totals"]["charged"] - run["totals"]["fees"]


def test_one_lane_failing_and_another_recovering_in_the_same_month_each_end_in_their_own_state(client):
    MAR = 4
    scenario = {"lanes": [
        lane("Priya", "month", [{"month": MAR, "type": "recover"}]), lane("Marco", "year"),
        lane("Lena", "month", [{"month": MAR, "type": "fail"}]),
    ]}

    run = play(client, scenario)

    priya, lena = by_name(run, "Priya"), by_name(run, "Lena")
    assert [m["status"] for m in priya["months"]] == ["paid"] * 12
    assert priya["months"][MAR]["attempts"] == 2
    assert lena["months"][MAR]["status"] == "failed"
    assert [m["status"] for m in lena["months"][MAR + 1:]] == ["cancelled"] * 7


def test_cancel_event_charges_that_month_and_stops_every_renewal_after_it(client):
    OCT = 10
    scenario = {"lanes": [
        lane("Priya", "month", [{"month": OCT, "type": "cancel"}]),
        lane("Marco", "year", [{"month": OCT, "type": "cancel"}]),
        lane("Lena", "month"),
    ]}

    run = play(client, scenario)

    priya = by_name(run, "Priya")
    assert [m["status"] for m in priya["months"][: OCT + 1]] == ["paid"] * (OCT + 1)
    assert priya["months"][OCT + 1]["status"] == "cancelled"
    assert priya["months"][11]["amount"] == 0
    marco = by_name(run, "Marco")
    assert [m["status"] for m in marco["months"][1:OCT + 1]] == ["covered"] * OCT
    assert marco["months"][11]["status"] == "cancelled"
    assert [m["status"] for m in by_name(run, "Lena")["months"]] == ["paid"] * 12


import pytest


def with_lena_events(events: list[dict], interval: str = "month") -> dict:
    return {"lanes": [lane("Priya", "month"), lane("Marco", "year"), lane("Lena", interval, events)]}


@pytest.mark.parametrize("scenario", [
    with_lena_events([], interval="weekly"),
    with_lena_events([{"month": 0, "type": "fail"}]),
    with_lena_events([{"month": 12, "type": "cancel"}]),
    with_lena_events([{"month": 3, "type": "refund"}]),
    with_lena_events([{"month": 3, "type": "fail"}, {"month": 3, "type": "cancel"}]),
    with_lena_events([{"month": 3, "type": "fail"}], interval="year"),
    with_lena_events([{"month": 3, "type": "recover"}], interval="year"),
    {"lanes": [lane("Priya", "month")]},
    {"lanes": []},
    {},
], ids=["bad interval", "month 0", "month 12", "unknown event", "two events one cell", "fail on yearly", "recover on yearly",
        "one lane", "no lanes", "no body"])
def test_an_invalid_scenario_is_rejected_before_any_clock_is_created(client, stripe_fake, scenario):
    response = client.post("/time-machine/runs", json=scenario)

    assert response.status_code == 422
    assert not hasattr(stripe_fake, "run_customers")


from fastapi.testclient import TestClient

from api.main import create_app


def client_with_held_jobs(stripe_fake, db_path):
    """Runs are queued, not played, until the test calls the returned function."""
    held = []
    app = create_app(stripe=stripe_fake, db_path=db_path, webhook_secret="whsec", web_url="http://x",
                     run_executor=held.append)
    return TestClient(app), lambda: [job() for job in held]


def test_a_second_play_is_refused_while_a_run_is_still_going(stripe_fake, db_path):
    client, finish_runs = client_with_held_jobs(stripe_fake, db_path)
    first = client.post("/time-machine/runs", json=plain_year())
    assert client.get(f"/time-machine/runs/{first.json()['run_id']}").json()["status"] == "running"

    second = client.post("/time-machine/runs", json=plain_year())

    assert second.status_code == 409
    assert "already running" in second.json()["detail"]

    finish_runs()
    third = client.post("/time-machine/runs", json=plain_year())
    assert third.status_code == 200


def test_starting_a_new_run_deletes_the_previous_runs_clocks(client, stripe_fake):
    first = client.post("/time-machine/runs", json=plain_year()).json()["run_id"]
    assert getattr(stripe_fake, "deleted_runs", []) == []

    second = client.post("/time-machine/runs", json=plain_year()).json()["run_id"]

    assert stripe_fake.deleted_runs == [first]
    assert client.get(f"/time-machine/runs/{second}").json()["status"] == "done"


def test_totals_add_up_only_what_was_actually_charged(client):
    # Worked by hand: $9 costs 26c + 30c = 56c in fees; $90 costs 261c + 30c = 291c.
    # Priya and Lena: 12 x $9 = $108, 12 x 56c = $6.72. Marco: $90, $2.91.
    run = play(client, plain_year())

    assert run["totals"] == {"charged": 30600, "fees": 1635, "refunds": 0, "keep": 28965, "currency": "usd"}
    assert run["by_customer"] == [
        {"name": "Priya", "plan": "month", "charged": 10800, "fees": 672, "keep": 10128},
        {"name": "Marco", "plan": "year", "charged": 9000, "fees": 291, "keep": 8709},
        {"name": "Lena", "plan": "month", "charged": 10800, "fees": 672, "keep": 10128},
    ]


def test_a_declined_renewal_adds_nothing_to_the_totals(client):
    # Lena pays months 0..7 only (8 x $9 = $72, 8 x 56c = $4.48) before her card is declined.
    run = play(client, with_lena_events([{"month": AUG, "type": "fail"}]))

    lena = next(c for c in run["by_customer"] if c["name"] == "Lena")
    assert lena == {"name": "Lena", "plan": "month", "charged": 7200, "fees": 448, "keep": 6752}


def test_latest_run_replays_the_saved_year_without_calling_stripe(client, stripe_fake):
    played = play(client, plain_year())
    stripe_fake.run_customers = None  # any further Stripe read would now crash

    latest = client.get("/time-machine/runs/latest")

    assert latest.status_code == 200
    assert latest.json() == played


def test_latest_run_is_not_found_before_anything_was_played(client):
    assert client.get("/time-machine/runs/latest").status_code == 404


def test_a_run_cut_short_by_a_restart_is_marked_stalled_and_play_works_again(stripe_fake, db_path):
    client, _never_finished = client_with_held_jobs(stripe_fake, db_path)
    run_id = client.post("/time-machine/runs", json=plain_year()).json()["run_id"]

    restarted, _ = client_with_held_jobs(stripe_fake, db_path)

    assert restarted.get(f"/time-machine/runs/{run_id}").json()["status"] == "stalled"
    assert restarted.post("/time-machine/runs", json=plain_year()).status_code == 200


def test_a_stripe_error_ends_the_run_as_failed_with_the_reason(client, stripe_fake):
    def boom(clock_id, frozen_time):
        raise RuntimeError("Stripe is down")

    stripe_fake.advance_run_clock = boom

    run = play(client, plain_year())

    assert run["status"] == "failed"
    assert "Stripe is down" in run["error"]
    assert len(by_name(run, "Priya")["months"]) == 1  # month 0 was saved before the failure


def test_the_page_can_poll_while_a_run_is_being_played_in_its_own_thread(stripe_fake, db_path):
    import time

    real_advance = stripe_fake.advance_run_clock
    stripe_fake.advance_run_clock = lambda clock_id, t: (time.sleep(0.01), real_advance(clock_id, t))
    # No executor given: the app plays the year in a real background thread, as in production.
    client = TestClient(create_app(stripe=stripe_fake, db_path=db_path, webhook_secret="whsec", web_url="http://x"))
    run_id = client.post("/time-machine/runs", json=plain_year()).json()["run_id"]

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
