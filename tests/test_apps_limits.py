"""Anyone can press the buttons, so every visitor-made object is limited per visitor, and the sandbox as a whole."""

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from tests.conftest import WEBHOOK_SECRET
from tests.test_apps import A, B, create
from tests.test_apps_data import year
from tests.test_apps_scoping import as_visitor, first_year, pay_first_dollar

C = "mm_" + "c" * 22
HOUR, DAY = 3600, 86400


@pytest.fixture
def limited(db_path, stripe_fake):
    """Builds an app whose limits are small and whose clock is the fake's, so a test can move time."""
    apps = []

    def build(**limits):
        app = create_app(
            stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://localhost:3000",
            run_executor=lambda job: job(), now=lambda: stripe_fake.clock_time, **limits,
        )
        apps.append(app)
        return TestClient(app)

    yield build
    for app in apps:
        app.state.con.close()


def test_a_visitor_can_only_make_a_few_apps_a_day(limited, stripe_fake):
    client = limited(apps_per_day=2)

    assert create(client, A, name="One").status_code == 200
    assert create(client, A, name="Two").status_code == 200
    third = create(client, A, name="Three")

    assert third.status_code == 429
    assert "try again" in third.json()["detail"].lower()
    assert as_visitor(client, A, "get", "/plans").json()["product"]["name"] == "Two"  # the refused call changed nothing
    assert create(client, B, name="Other").status_code == 200  # someone else is not affected
    stripe_fake.clock_time += DAY + 1
    assert create(client, A, name="Three").status_code == 200


def test_the_sandbox_has_room_for_only_so_many_apps_at_once(limited):
    client = limited(max_live_apps=2)

    assert create(client, A, name="One").status_code == 200
    assert create(client, B, name="Two").status_code == 200
    full = create(client, C, name="Three")

    assert full.status_code == 503
    assert "full" in full.json()["detail"].lower()
    assert create(client, A, name="One again").status_code == 200  # replacing your own app takes no new room


def test_each_visitor_has_their_own_price_change_allowance(limited):
    client = limited(price_changes_per_hour=2)
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")

    def change(session, month):
        return as_visitor(client, session, "post", "/prices", json={"month": month, "year": month * 10})

    assert change(A, 1000).status_code == 200
    assert change(A, 1100).status_code == 200
    assert change(A, 1200).status_code == 429
    assert change(B, 1000).status_code == 200  # B has not used any
    assert client.post("/prices", json={"month": 1000, "year": 10000}).status_code == 200  # nor has SafePlate


def test_a_visitors_price_change_touches_only_their_app(limited):
    client = limited()
    create(client, A, name="TaskTide", month=1200)
    create(client, B, name="Lumen", month=700)

    as_visitor(client, A, "post", "/prices", json={"month": 1500, "year": 15000})

    prices = lambda s: {p["interval"]: p["amount"] for p in as_visitor(client, s, "get", "/plans").json()["plans"]}
    assert prices(A) == {"month": 1500, "year": 15000}
    assert prices(B) == {"month": 700, "year": 7000}
    assert prices(None) == {"month": 900, "year": 9000}


def test_restore_brings_back_the_prices_the_app_was_created_with(limited):
    client = limited(price_changes_per_hour=1)
    create(client, A, name="TaskTide", month=1200)
    as_visitor(client, A, "post", "/prices", json={"month": 1500, "year": 15000})

    response = as_visitor(client, A, "post", "/prices/restore")

    assert response.status_code == 200
    assert {p["interval"]: p["amount"] for p in response.json()["plans"]} == {"month": 1200, "year": 12000}


def test_a_visitor_can_only_play_a_few_years_an_hour_but_safeplate_is_unlimited(limited, stripe_fake):
    client = limited(runs_per_hour=2)
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")

    def new_year(session):  # a year per first customer, so each fresh one starts with a new payment
        pay_first_dollar(client, stripe_fake, session)
        return as_visitor(client, session, "post", "/time-machine/runs", json=first_year())

    assert new_year(A).status_code == 200
    assert new_year(A).status_code == 200
    moves = len(stripe_fake.advances)
    third = new_year(A)

    assert third.status_code == 429
    assert len(stripe_fake.advances) == moves  # nothing moved in Stripe for the refused one
    assert new_year(B).status_code == 200
    for _ in range(4):
        assert as_visitor(client, None, "post", "/time-machine/runs", json=year()).status_code == 200
    stripe_fake.clock_time += HOUR + 1
    assert as_visitor(client, A, "post", "/time-machine/runs", json=first_year()).status_code == 200
