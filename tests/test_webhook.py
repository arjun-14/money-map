from dataclasses import replace

import pytest

from api.gateway import PaymentDetails
from tests.conftest import VISITOR, completed_event, deliver, sign

FIRST_PAYMENT = PaymentDetails(
    session_id="cs_test_1",
    payment_intent_id="pi_test_1",
    customer_name="Priya",
    customer_email="priya@example.com",
    card_brand="visa",
    card_last4="4242",
    currency="usd",
    interval="month",
    gross=900,
    fee=56,
    net=844,
    paid_at=1795996800,  # 2026-11-29 00:00:00 UTC
    available_on=1796083200,  # 2026-11-30 00:00:00 UTC
    session=VISITOR,
)


@pytest.fixture
def client(client):
    """The paying visitor's browser."""
    client.cookies.set("mm_session", VISITOR)
    return client


def test_completed_checkout_makes_payment_readable(client, stripe_fake):
    stripe_fake.payments["cs_test_1"] = FIRST_PAYMENT

    response = deliver(client, completed_event("evt_1", "cs_test_1"))
    assert response.status_code == 200

    payment = client.get("/payments/by-session/cs_test_1").json()
    assert (payment["gross"], payment["fee"], payment["net"]) == (900, 56, 844)
    assert payment["currency"] == "usd"
    assert payment["interval"] == "month"


def test_forged_webhook_is_rejected_and_leaves_no_trace_so_the_real_event_still_counts(
    client, stripe_fake
):
    stripe_fake.payments["cs_test_1"] = FIRST_PAYMENT
    body = completed_event("evt_1", "cs_test_1")

    forged = deliver(client, body, signature=sign(body, secret="whsec_not_ours"))
    real = deliver(client, body)

    assert forged.status_code == 400
    # Had the forged request marked evt_1 as seen, the real delivery would be a "duplicate".
    assert real.json() == {"received": True}


def test_replayed_event_is_acknowledged_but_changes_nothing(client, stripe_fake):
    stripe_fake.payments["cs_test_1"] = FIRST_PAYMENT
    body = completed_event("evt_1", "cs_test_1")
    deliver(client, body)

    # Stripe's data moves on, then the very same event is delivered again.
    stripe_fake.payments["cs_test_1"] = replace(FIRST_PAYMENT, fee=999, net=-99)
    replay = deliver(client, body)

    assert replay.status_code == 200
    assert replay.json() == {"received": True, "duplicate": True}
    payment = client.get("/payments/by-session/cs_test_1").json()
    assert (payment["fee"], payment["net"]) == (56, 844)


def test_event_types_we_do_not_handle_are_acknowledged_and_ignored(client):
    body = completed_event("evt_other", "cs_test_1", event_type="customer.created")

    response = deliver(client, body)

    assert response.status_code == 200
    assert client.get("/payments/by-session/cs_test_1").status_code == 404


def test_a_checkout_that_no_visitor_started_is_acknowledged_and_saves_nothing(client, stripe_fake):
    stripe_fake.payments["cs_test_1"] = replace(FIRST_PAYMENT, session=None)  # say, made in the Stripe Dashboard
    body = completed_event("evt_1", "cs_test_1")

    assert deliver(client, body).status_code == 200
    assert deliver(client, body).json() == {"received": True, "duplicate": True}

    assert client.app.state.con.execute("SELECT count(*) FROM payments").fetchone() == (0,)
