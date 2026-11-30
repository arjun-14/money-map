from api.catalog import save_price


def test_subscribe_returns_stripe_checkout_url_for_the_seeded_price(client, db_path, stripe_fake):
    save_price(db_path, product_id="prod_test_1", price_id="price_test_9usd")

    response = client.post("/checkout")

    assert response.status_code == 200
    assert response.json() == {"url": "https://checkout.stripe.test/c/pay/cs_test_abc"}
    (checkout,) = stripe_fake.checkouts
    assert checkout["price_id"] == "price_test_9usd"
    assert checkout["success_url"] == (
        "http://localhost:3000/success?session_id={CHECKOUT_SESSION_ID}"
    )
    assert checkout["cancel_url"] == "http://localhost:3000/"


def test_subscribe_before_seeding_tells_you_to_run_make_seed(client):
    response = client.post("/checkout")

    assert response.status_code == 503
    assert "make seed" in response.json()["detail"]
