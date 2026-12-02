from tests.conftest import VISITOR


def test_plans_lists_monthly_before_yearly_with_amounts_in_cents(owner, stripe_fake):
    catalog = stripe_fake.app_catalogs[VISITOR]
    stripe_fake.app_catalogs[VISITOR] = type(catalog)(catalog.product_name, None, catalog.plans[::-1])  # yearly first

    response = owner.get("/plans")

    assert response.status_code == 200
    assert response.json() == {
        "product": {"name": "TaskTide", "description": None},
        "plans": [
            {"price_id": f"price_{VISITOR}_month_900", "interval": "month", "amount": 900, "currency": "usd"},
            {"price_id": f"price_{VISITOR}_year_9000", "interval": "year", "amount": 9000, "currency": "usd"},
        ],
        "original": {"month": 900, "year": 9000},
    }


def test_health_answers_without_touching_stripe(client):
    assert client.get("/health").json() == {"ok": True}
