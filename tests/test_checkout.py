from tests.conftest import VISITOR, create_my_app, visitor_client

MONTHLY, YEARLY = f"price_{VISITOR}_month_900", f"price_{VISITOR}_year_9000"


def test_subscribing_to_a_listed_plan_returns_stripe_checkout_url_for_that_price(owner, stripe_fake):
    response = owner.post("/checkout", json={"price_id": YEARLY})

    assert response.status_code == 200
    assert response.json() == {"url": "https://checkout.stripe.test/c/pay/cs_test_abc"}
    (checkout,) = stripe_fake.checkouts
    assert checkout["price_id"] == YEARLY
    assert checkout["success_url"] == (
        "http://localhost:3000/success?session_id={CHECKOUT_SESSION_ID}"
    )
    assert checkout["cancel_url"] == "http://localhost:3000/pricing"


def test_a_price_that_is_not_one_of_the_apps_plans_is_refused_and_starts_no_checkout(owner, stripe_fake):
    response = owner.post("/checkout", json={"price_id": "price_someone_elses_1000"})

    assert response.status_code == 400
    assert "plan" in response.json()["detail"].lower()
    assert stripe_fake.checkouts == []


def test_a_trailing_slash_on_the_web_url_does_not_double_the_slash(db_path, stripe_fake):
    client = visitor_client(db_path, stripe_fake, web_url="https://app.example.com/")
    create_my_app(client)

    client.post("/checkout", json={"price_id": MONTHLY})

    (checkout,) = stripe_fake.checkouts
    assert checkout["success_url"] == "https://app.example.com/success?session_id={CHECKOUT_SESSION_ID}"
    assert checkout["cancel_url"] == "https://app.example.com/pricing"
    client.app.state.con.close()
