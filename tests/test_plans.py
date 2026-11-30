def test_plans_lists_monthly_before_yearly_with_amounts_in_cents(client):
    response = client.get("/plans")

    assert response.status_code == 200
    assert response.json() == {
        "product": {
            "name": "SafePlate Pro",
            "description": "Allergen classifier for restaurant menus.",
        },
        "plans": [
            {"price_id": "price_month_900", "interval": "month", "amount": 900, "currency": "usd"},
            {"price_id": "price_year_9000", "interval": "year", "amount": 9000, "currency": "usd"},
        ],
    }


def test_plans_before_seeding_tells_you_to_run_make_seed(client, stripe_fake):
    stripe_fake.catalog = None

    response = client.get("/plans")

    assert response.status_code == 503
    assert "make seed" in response.json()["detail"]


def test_health_answers_without_touching_stripe(client):
    assert client.get("/health").json() == {"ok": True}
