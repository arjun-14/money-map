from api.upgrades import proration_date
from tests.conftest import DEC_1_2026


def start(client):
    response = client.post("/upgrades")
    assert response.status_code == 200
    return response.json()


def test_start_sets_up_one_ready_customer_without_exposing_stripe_ids(client):
    upgrade = start(client)
    assert upgrade["status"] == "ready"
    assert upgrade["customer_name"] == "Priya"
    assert "setup" not in upgrade and "clock_id" not in str(upgrade)


def test_proration_date_is_noon_utc_on_that_december_day():
    assert proration_date(1) == DEC_1_2026 + 12 * 3600
    assert proration_date(14) == DEC_1_2026 + 13 * 86400 + 12 * 3600


def test_preview_lines_add_up_to_the_total(client):
    upgrade = start(client)
    preview = client.get(f"/upgrades/{upgrade['upgrade_id']}/preview", params={"day": 14}).json()
    assert preview["total"] == sum(line["amount"] for line in preview["lines"])
    credit, new_plan = preview["lines"]
    assert credit["amount"] == -508 and new_plan["amount"] == 8667  # the sandbox's numbers for Dec 14
    assert preview["total"] == 8159 and preview["currency"] == "usd"


def test_the_invoice_stripe_creates_matches_the_preview_to_the_cent(client):
    upgrade = start(client)
    for day in (2, 14, 30):
        preview = client.get(f"/upgrades/{upgrade['upgrade_id']}/preview", params={"day": day}).json()["total"]
        assert preview > 0
    expected = client.get(f"/upgrades/{upgrade['upgrade_id']}/preview", params={"day": 14}).json()
    confirmed = client.post(f"/upgrades/{upgrade['upgrade_id']}/confirm", json={"day": 14}).json()
    assert confirmed["status"] == "confirmed" and confirmed["day"] == 14
    assert confirmed["result"]["total"] == expected["total"]
    assert confirmed["result"]["preview_total"] == confirmed["result"]["total"]
    assert confirmed["result"]["lines"] == expected["lines"]
    assert confirmed["result"]["fee"] + confirmed["result"]["net"] == expected["total"]


def test_a_confirmed_upgrade_is_saved_and_cannot_be_confirmed_or_previewed_again(client):
    upgrade = start(client)
    client.post(f"/upgrades/{upgrade['upgrade_id']}/confirm", json={"day": 10})
    latest = client.get("/upgrades/latest").json()
    assert latest["status"] == "confirmed" and latest["result"]["total"] > 0
    assert client.post(f"/upgrades/{upgrade['upgrade_id']}/confirm", json={"day": 10}).status_code == 409
    assert client.get(f"/upgrades/{upgrade['upgrade_id']}/preview", params={"day": 10}).status_code == 409


def test_days_outside_december_2_to_30_are_rejected(client, stripe_fake):
    upgrade = start(client)
    for day in (0, 1, 31, 99):
        assert client.get(f"/upgrades/{upgrade['upgrade_id']}/preview", params={"day": day}).status_code == 422
        assert client.post(f"/upgrades/{upgrade['upgrade_id']}/confirm", json={"day": day}).status_code == 422
    assert stripe_fake.upgrade_applied == []  # nothing reached Stripe


def test_unknown_upgrade_and_nothing_started_are_404(client):
    assert client.get("/upgrades/latest").status_code == 404
    assert client.get("/upgrades/nope/preview", params={"day": 5}).status_code == 404
    assert client.post("/upgrades/nope/confirm", json={"day": 5}).status_code == 404


def test_starting_again_replaces_the_previous_demo(client, stripe_fake):
    first, second = start(client), start(client)
    assert first["upgrade_id"] != second["upgrade_id"]
    assert stripe_fake.upgrade_clocks_deleted == 2
    assert client.get("/upgrades/latest").json()["upgrade_id"] == second["upgrade_id"]
