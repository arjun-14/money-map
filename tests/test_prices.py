import pytest
from fastapi.testclient import TestClient

from api.main import create_app


def plans(client):
    return {p["interval"]: p["amount"] for p in client.get("/plans").json()["plans"]}


def test_a_new_price_becomes_the_plan_on_the_pricing_page(client):
    response = client.post("/prices", json={"month": 1200, "year": 12000})

    assert response.status_code == 200
    assert {p["interval"]: p["amount"] for p in response.json()["plans"]} == {"month": 1200, "year": 12000}
    assert plans(client) == {"month": 1200, "year": 12000}  # what /pricing reads


def test_restore_brings_back_the_seeded_nine_and_ninety(client):
    client.post("/prices", json={"month": 1500, "year": 15000})

    response = client.post("/prices/restore")

    assert response.status_code == 200
    assert plans(client) == {"month": 900, "year": 9000}


@pytest.mark.parametrize("body", [
    {"month": 400, "year": 9000},     # under $5 a month
    {"month": 2100, "year": 9000},    # over $20 a month
    {"month": 900, "year": 4900},     # under $50 a year
    {"month": 900, "year": 20100},    # over $200 a year
    {"month": 950, "year": 9000},     # whole dollars only, like the slider
    {"month": "12", "year": 12000},   # cents are integers
    {"month": 1200},                  # both plans every time
])
def test_prices_outside_the_slider_are_refused_and_change_nothing(client, body):
    response = client.post("/prices", json=body)

    assert response.status_code == 422
    assert plans(client) == {"month": 900, "year": 9000}


def test_before_seeding_it_tells_you_to_run_make_seed(client, stripe_fake):
    stripe_fake.catalog = None

    response = client.post("/prices", json={"month": 1200, "year": 12000})

    assert response.status_code == 503
    assert "make seed" in response.json()["detail"]


def test_price_changes_are_limited_per_hour_but_restore_is_not(db_path, stripe_fake):
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret="whsec_x", web_url="http://localhost:3000",
        price_changes_per_hour=2,
    )
    client = TestClient(app)

    assert client.post("/prices", json={"month": 1000, "year": 10000}).status_code == 200
    assert client.post("/prices", json={"month": 1100, "year": 11000}).status_code == 200
    limited = client.post("/prices", json={"month": 1200, "year": 12000})

    assert limited.status_code == 429
    assert plans(client) == {"month": 1100, "year": 11000}  # the refused call changed nothing
    assert client.post("/prices/restore").status_code == 200
    assert plans(client) == {"month": 900, "year": 9000}
    app.state.con.close()


def test_a_key_without_prices_write_gets_a_clear_message_not_a_crash(client, stripe_fake):
    import stripe

    def refuse(month, year):
        raise stripe.PermissionError("Permission denied", http_status=403)

    stripe_fake.set_prices = refuse

    response = client.post("/prices", json={"month": 1200, "year": 12000})

    assert response.status_code == 502
    assert "Prices (write)" in response.json()["detail"]
