from tests.test_webhook import FIRST_PAYMENT, client  # noqa: F401 - the paying visitor's browser


def test_a_paid_session_is_found_even_if_the_webhook_has_not_arrived(client, stripe_fake):
    stripe_fake.payments["cs_test_1"] = FIRST_PAYMENT

    response = client.get("/payments/by-session/cs_test_1")

    assert response.status_code == 200
    payment = response.json()
    assert (payment["gross"], payment["fee"], payment["net"]) == (900, 56, 844)
    assert payment["interval"] == "month"
