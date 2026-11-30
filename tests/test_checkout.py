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
