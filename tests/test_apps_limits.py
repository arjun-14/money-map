"""Anyone can press the buttons, so every visitor-made object is limited per visitor, and the sandbox as a whole."""

import pytest
from fastapi.testclient import TestClient

from api.main import create_app
from tests.conftest import WEBHOOK_SECRET
from tests.test_apps import A, B, create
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


def test_a_visitor_can_only_play_a_few_years_an_hour(limited, stripe_fake):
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
    stripe_fake.clock_time += HOUR + 1
    assert as_visitor(client, A, "post", "/time-machine/runs", json=first_year()).status_code == 200
