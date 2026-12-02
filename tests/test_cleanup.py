"""Visitor data lives for 24 hours. Cleanup finds expired apps in Stripe itself, so a wiped database cannot hide one."""

import os

import pytest
from fastapi.testclient import TestClient

from api.db import connect
from api.main import create_app
from tests.conftest import WEBHOOK_SECRET
from tests.test_apps import A, B, create
from tests.test_apps_data import my_year, pay_and_play, play_and_ingest, year
from tests.test_apps_scoping import as_visitor, pay_first_dollar

DAY = 86400
TOKEN = "nightly-secret"


@pytest.fixture
def api(db_path, stripe_fake):
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://localhost:3000",
        run_executor=lambda job: job(), now=lambda: stripe_fake.clock_time, cleanup_token=TOKEN,
    )
    yield TestClient(app)
    app.state.con.close()


def cleanup(client, token=TOKEN):
    client.cookies.clear()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return client.post("/admin/cleanup", headers=headers)


def rows(db_path, sql):
    con = connect(db_path)
    try:
        return con.execute(sql).fetchall()
    finally:
        con.close()


def test_only_the_job_with_the_token_can_run_cleanup(api, stripe_fake):
    create(api, A, name="TaskTide")
    stripe_fake.clock_time += 2 * DAY

    assert cleanup(api, token=None).status_code == 401
    assert cleanup(api, token="wrong").status_code == 401
    assert stripe_fake.deleted_sessions == []
    assert cleanup(api).status_code == 200


def test_cleanup_is_closed_when_no_token_is_configured(db_path, stripe_fake):
    app = create_app(stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://x")
    client = TestClient(app)

    assert client.post("/admin/cleanup", headers={"Authorization": "Bearer "}).status_code == 401
    assert client.post("/admin/cleanup").status_code == 401
    app.state.con.close()


def test_an_app_older_than_a_day_is_removed_and_a_younger_one_is_kept(api, stripe_fake):
    create(api, A, name="Old")
    stripe_fake.clock_time += DAY - 60
    create(api, B, name="Young")
    stripe_fake.clock_time += 120  # A is now 24h + 1 min old; B is 2 min old

    result = cleanup(api).json()

    assert result["removed"] == 1
    assert stripe_fake.deleted_sessions == [A]
    assert as_visitor(api, A, "get", "/plans").status_code == 404
    assert as_visitor(api, B, "get", "/plans").json()["product"]["name"] == "Young"
    assert as_visitor(api, None, "get", "/plans").json()["product"]["name"] == "SafePlate Pro"


def test_cleanup_deletes_the_visitors_saved_rows_and_leaves_everyone_elses(api, stripe_fake, db_path):
    create(api, A, name="Old")
    pay_and_play(api, stripe_fake, A)
    as_visitor(api, A, "post", "/upgrades")
    stripe_fake.clock_time += DAY - 60
    create(api, B, name="Young")
    pay_and_play(api, stripe_fake, B)
    play_and_ingest(api, None, year())
    stripe_fake.clock_time += 120

    assert cleanup(api).json()["removed"] == 1

    api.app.state.con.close()  # let the test read the file; the fixture closes it again
    for table in ("runs", "upgrades", "raw_subscriptions", "raw_invoices", "visitor_customers"):
        assert rows(db_path, f"SELECT count(*) FROM {table} WHERE session = '{A}'") == [(0,)], table
    assert rows(db_path, f"SELECT count(*) FROM run_months WHERE run_id IN (SELECT run_id FROM runs WHERE session = '{A}')") == [(0,)]
    assert rows(db_path, f"SELECT count(*) FROM raw_subscriptions WHERE session = '{B}'") == [(1,)]
    assert rows(db_path, "SELECT count(*) FROM raw_subscriptions WHERE session = ''") == [(3,)]


def test_after_cleanup_the_visitors_screens_are_empty_not_stale(api, stripe_fake):
    create(api, A, name="Old")
    pay_and_play(api, stripe_fake, A, cancel=3)
    assert as_visitor(api, A, "get", "/metrics").json()["months"] != []
    stripe_fake.clock_time += 2 * DAY

    cleanup(api)

    assert as_visitor(api, A, "get", "/metrics").json() == {"currency": "usd", "customers": 0, "months": []}
    assert as_visitor(api, A, "get", "/playground").json()["customers"] == []
    assert as_visitor(api, A, "get", "/time-machine/runs/latest").status_code == 404


def test_cleanup_forgets_the_clocks_of_added_customers(api, stripe_fake, db_path):
    create(api, A, name="Old")
    pay_first_dollar(api, stripe_fake, A)
    year = my_year()
    year["lanes"].append({"name": "Marco", "interval": "month", "join_period": 2, "events": []})
    play_and_ingest(api, A, year)
    stripe_fake.clock_time += 2 * DAY

    assert cleanup(api).json()["removed"] == 1

    api.app.state.con.close()  # let the test read the file; the fixture closes it again
    assert rows(db_path, "SELECT count(*) FROM run_lanes") == [(0,)]


def test_cleanup_finds_expired_apps_even_after_the_database_was_wiped(db_path, stripe_fake):
    def boot():
        return create_app(
            stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://x",
            now=lambda: stripe_fake.clock_time, cleanup_token=TOKEN,
        )

    app = boot()
    create(TestClient(app), A, name="Old")
    app.state.con.close()
    os.remove(db_path)  # Render's free disk, wiped on restart
    stripe_fake.clock_time += 2 * DAY
    app = boot()

    assert cleanup(TestClient(app)).json()["removed"] == 1
    assert stripe_fake.deleted_sessions == [A]
    app.state.con.close()


def test_making_a_new_app_first_clears_out_expired_ones(api, stripe_fake):
    create(api, A, name="Old")
    stripe_fake.clock_time += 2 * DAY

    create(api, B, name="New")

    assert stripe_fake.deleted_sessions == [A]


def test_a_failure_while_clearing_never_stops_a_visitor_making_their_app(api, stripe_fake):
    create(api, A, name="Old")
    stripe_fake.clock_time += 2 * DAY
    stripe_fake.delete_visitor_data = lambda session: (_ for _ in ()).throw(RuntimeError("Stripe is down"))

    assert create(api, B, name="New").status_code == 200


def test_replacing_an_app_clears_the_old_apps_numbers_from_every_screen(api, stripe_fake):
    create(api, A, name="First")
    pay_and_play(api, stripe_fake, A, cancel=3)
    assert as_visitor(api, A, "get", "/metrics").json()["months"] != []
    assert as_visitor(api, A, "get", "/playground").json()["customers"] != []

    create(api, A, name="Second")  # same visitor, a new app: no cleanup run, no rebuild

    assert as_visitor(api, A, "get", "/metrics").json()["months"] == []
    assert as_visitor(api, A, "get", "/playground").json()["customers"] == []
    assert as_visitor(api, A, "get", "/flow/months").json() == {"months": []}
