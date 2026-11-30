def test_subscribing_to_a_listed_plan_returns_stripe_checkout_url_for_that_price(client, stripe_fake):
    response = client.post("/checkout", json={"price_id": "price_year_9000"})

    assert response.status_code == 200
    assert response.json() == {"url": "https://checkout.stripe.test/c/pay/cs_test_abc"}
    (checkout,) = stripe_fake.checkouts
    assert checkout["price_id"] == "price_year_9000"
    assert checkout["success_url"] == (
        "http://localhost:3000/success?session_id={CHECKOUT_SESSION_ID}"
    )
    assert checkout["cancel_url"] == "http://localhost:3000/pricing"


def test_a_price_that_is_not_a_safeplate_plan_is_refused_and_starts_no_checkout(client, stripe_fake):
    response = client.post("/checkout", json={"price_id": "price_someone_elses_1000"})

    assert response.status_code == 400
    assert "plan" in response.json()["detail"].lower()
    assert stripe_fake.checkouts == []


def test_a_trailing_slash_on_the_web_url_does_not_double_the_slash(db_path, stripe_fake):
    from fastapi.testclient import TestClient

    from api.main import create_app

    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret="whsec_x", web_url="https://app.example.com/"
    )

    TestClient(app).post("/checkout", json={"price_id": "price_month_900"})

    (checkout,) = stripe_fake.checkouts
    assert checkout["success_url"] == "https://app.example.com/success?session_id={CHECKOUT_SESSION_ID}"
    assert checkout["cancel_url"] == "https://app.example.com/pricing"
