"""A year of several customers over HTTP: who may be added, and what the other screens read afterwards."""

import pytest

from tests.test_apps import A, B, create
from tests.test_apps_scoping import as_visitor
from tests.test_first_customer import api, pay, subscribe  # noqa: F401 - `api` is a fixture
from tests.test_first_year import DEC_14
from tests.test_first_year_api import first_customer, latest, paid, start, year
from tests.test_year_lanes import joiner


def with_added(*lanes) -> dict:
    body = year()
    body["lanes"] += lanes
    return body


def test_play_runs_every_added_customer_from_their_joining_period(api, stripe_fake):
    paid(api, stripe_fake)

    assert start(api, with_added(joiner("  Marco ", join=5), joiner("Lena", "year", join=3))).status_code == 200

    run = latest(api).json()
    assert run["status"] == "done", run["error"]
    assert [(l["name"], l["join_period"]) for l in run["lanes"]] == [("Priya", 0), ("Marco", 5), ("Lena", 3)]
    assert run["totals"]["charged"] == 12 * 900 + 7 * 900 + 9000


def test_an_added_customer_may_join_on_the_checkout_day(api, stripe_fake):
    paid(api, stripe_fake)

    assert start(api, with_added(joiner(join=0))).status_code == 200

    run = latest(api).json()
    assert run["status"] == "done", run["error"]
    assert run["totals"]["charged"] == 24 * 900


def test_the_first_customer_always_joins_at_checkout_whatever_the_browser_says(api, stripe_fake):
    paid(api, stripe_fake)
    body = year()
    body["lanes"][0]["join_period"] = 4

    assert start(api, body).status_code == 200

    assert latest(api).json()["lanes"][0]["join_period"] == 0


@pytest.mark.parametrize("lanes, why", [
    ([joiner("   ")], "needs a name"),
    ([joiner("priya")], "different names"),
    ([joiner("Marco"), joiner("marco")], "different names"),
    ([joiner(join=5, events=[{"month": 2, "type": "leave"}])], "after they join"),
])
def test_an_added_customer_that_cannot_be_played_is_refused_before_anything_is_made(api, stripe_fake, lanes, why):
    paid(api, stripe_fake)

    refused = start(api, with_added(*lanes))

    assert refused.status_code == 422
    assert why in str(refused.json()["detail"])
    assert stripe_fake.lane_sessions == []


def test_nobody_can_join_yearly_when_the_app_has_no_yearly_plan(api, stripe_fake):
    stripe_fake.clock_time = DEC_14
    create(api, A, name="TaskTide", yearly=False)
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")

    refused = start(api, with_added(joiner(interval="year")))

    assert refused.status_code == 422
    assert "no yearly plan" in refused.json()["detail"]


def test_founder_metrics_and_the_playground_read_everyone_in_the_year(api, stripe_fake):
    paid(api, stripe_fake)

    start(api, with_added(joiner("Marco", join=5), joiner("Lena", "year", join=3)))

    metrics = as_visitor(api, A, "get", "/metrics").json()
    assert metrics["customers"] == 3
    assert sum(m["charged"] for m in metrics["months"]) == 19 * 900 + 9000
    playground = as_visitor(api, A, "get", "/playground").json()
    assert sorted(c["name"] for c in playground["customers"]) == ["Lena", "Marco", "Priya"]


def test_two_visitors_building_different_years_never_see_each_others_customers(api, stripe_fake):
    paid(api, stripe_fake)
    create(api, B, name="Lumen")
    subscribe(api, B)
    pay(api, stripe_fake, "cs_test_2", "evt_2")
    start(api, with_added(joiner("Marco")))
    mine = latest(api).json()
    others = year()
    others["lanes"].append(joiner("Zed"))

    assert as_visitor(api, B, "post", "/time-machine/runs", json=others).status_code == 200

    theirs = as_visitor(api, B, "get", "/time-machine/runs/latest").json()
    assert [l["name"] for l in theirs["lanes"]][1:] == ["Zed"]
    assert latest(api).json() == mine
    assert as_visitor(api, B, "get", f"/time-machine/runs/{mine['run_id']}").status_code == 404
    names = {c["name"] for c in as_visitor(api, B, "get", "/playground").json()["customers"]}
    assert "Marco" not in names and "Zed" in names
