"""The upgrade demo for a visitor's own app: their prices, their clock, nobody else's."""

from tests.test_apps import A, B, create
from tests.test_apps_scoping import as_visitor


def start(client, session):
    return as_visitor(client, session, "post", "/upgrades")


def test_a_visitor_upgrades_on_their_own_app(client, stripe_fake):
    create(client, A, name="TaskTide")

    response = start(client, A)

    assert response.status_code == 200
    assert response.json()["status"] == "ready"
    assert stripe_fake.upgrade_sessions == [A]


def test_one_visitor_never_sees_anothers_upgrade(client):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    upgrade_id = start(client, A).json()["upgrade_id"]

    assert as_visitor(client, A, "get", "/upgrades/latest").json()["upgrade_id"] == upgrade_id
    assert as_visitor(client, B, "get", "/upgrades/latest").status_code == 404
    assert as_visitor(client, None, "get", "/upgrades/latest").status_code == 404
    for visitor in (B, None):
        assert as_visitor(client, visitor, "get", f"/upgrades/{upgrade_id}/preview", params={"day": 14}).status_code == 404
        assert as_visitor(client, visitor, "post", f"/upgrades/{upgrade_id}/confirm", json={"day": 14}).status_code == 404
    # and the owner can still use it
    assert as_visitor(client, A, "get", f"/upgrades/{upgrade_id}/preview", params={"day": 14}).status_code == 200


def test_starting_again_clears_only_your_own_upgrade_clocks(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")

    start(client, A)
    start(client, B)
    start(client, A)

    assert stripe_fake.deleted_upgrade_sessions == [A, B, A]


def test_an_app_without_a_yearly_plan_explains_why_it_cannot_upgrade(client, stripe_fake):
    create(client, A, name="TaskTide", yearly=False)

    response = start(client, A)

    assert response.status_code == 409
    assert "yearly" in response.json()["detail"].lower()
    assert stripe_fake.upgrade_sessions == []


def test_a_visitor_who_has_not_created_an_app_cannot_start_an_upgrade(client, stripe_fake):
    response = start(client, A)

    assert response.status_code == 404
    assert stripe_fake.upgrade_sessions == []
