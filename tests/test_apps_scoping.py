"""Two visitors, one sandbox: checkout and the time machine must only ever touch the caller's own app."""

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from tests.conftest import WEBHOOK_SECRET
from tests.test_apps import A, B, create, get_as
from tests.test_runs import plain_year


def as_visitor(client, session, method, path, **kwargs):
    client.cookies.clear()
    if session:
        client.cookies.set("mm_session", session)
    response = getattr(client, method)(path, **kwargs)
    client.cookies.clear()
    return response


def price_of(client, session, interval):
    plans = get_as(client, session, "/plans").json()["plans"]
    return next(p["price_id"] for p in plans if p["interval"] == interval)


# Checkout

def test_a_visitor_can_subscribe_to_their_own_plan(client, stripe_fake):
    create(client, A, name="TaskTide")

    response = as_visitor(client, A, "post", "/checkout", json={"price_id": price_of(client, A, "month")})

    assert response.status_code == 200
    (checkout,) = stripe_fake.checkouts
    assert checkout["session"] == A


def test_a_visitor_cannot_start_checkout_for_safeplate_or_for_someone_elses_price(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")

    safeplate = as_visitor(client, A, "post", "/checkout", json={"price_id": "price_month_900"})
    others = as_visitor(client, A, "post", "/checkout", json={"price_id": price_of(client, B, "month")})

    assert safeplate.status_code == others.status_code == 400
    assert stripe_fake.checkouts == []


def test_safeplate_refuses_a_visitors_price(client, stripe_fake):
    create(client, A, name="TaskTide")

    response = as_visitor(client, None, "post", "/checkout", json={"price_id": price_of(client, A, "month")})

    assert response.status_code == 400
    assert stripe_fake.checkouts == []


# Time machine

def test_a_visitors_run_is_bought_at_their_own_prices_and_tagged_with_their_session(client, stripe_fake):
    create(client, A, name="TaskTide")

    started = as_visitor(client, A, "post", "/time-machine/runs", json=plain_year())

    assert started.status_code == 200
    assert stripe_fake.run_sessions == [A]


def test_one_visitor_never_sees_anothers_run(client):
    create(client, A, name="TaskTide")
    run_id = as_visitor(client, A, "post", "/time-machine/runs", json=plain_year()).json()["run_id"]

    assert as_visitor(client, A, "get", f"/time-machine/runs/{run_id}").status_code == 200
    assert as_visitor(client, A, "get", "/time-machine/runs/latest").json()["run_id"] == run_id
    assert as_visitor(client, B, "get", f"/time-machine/runs/{run_id}").status_code == 404
    assert as_visitor(client, B, "get", "/time-machine/runs/latest").status_code == 404
    assert as_visitor(client, None, "get", "/time-machine/runs/latest").status_code == 404
    assert as_visitor(client, None, "get", f"/time-machine/runs/{run_id}").status_code == 404


def test_playing_again_deletes_only_your_own_previous_clocks(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    a1 = as_visitor(client, A, "post", "/time-machine/runs", json=plain_year()).json()["run_id"]
    b1 = as_visitor(client, B, "post", "/time-machine/runs", json=plain_year()).json()["run_id"]

    as_visitor(client, A, "post", "/time-machine/runs", json=plain_year())

    assert stripe_fake.deleted_runs == [a1]
    assert b1 not in stripe_fake.deleted_runs


def test_a_year_running_for_one_visitor_does_not_block_another(db_path, stripe_fake):
    pending = []
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET,
        web_url="http://localhost:3000", run_executor=pending.append,  # never plays: stays "running"
    )
    client = TestClient(app)
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")

    first = as_visitor(client, A, "post", "/time-machine/runs", json=plain_year())
    again = as_visitor(client, A, "post", "/time-machine/runs", json=plain_year())
    other = as_visitor(client, B, "post", "/time-machine/runs", json=plain_year())

    assert first.status_code == 200
    assert again.status_code == 409
    assert other.status_code == 200
    app.state.con.close()
