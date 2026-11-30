"""StripeGateway turns Stripe's real response objects into PaymentDetails.

The stub client below stands in for Stripe's HTTP API only. It returns genuine stripe-python
objects (StripeObject), not dicts, because that difference is what broke the first real payment.
"""

from types import SimpleNamespace

from stripe import StripeObject

from api.gateway import PaymentDetails, StripeGateway


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


class StubStripeClient:
    def __init__(self, session, invoice_payments, payment_intent):
        self.v1 = SimpleNamespace(
            checkout=SimpleNamespace(
                sessions=SimpleNamespace(retrieve=lambda session_id, params=None: session)
            ),
            invoice_payments=SimpleNamespace(list=lambda params=None: invoice_payments),
            payment_intents=SimpleNamespace(
                retrieve=lambda intent_id, params=None: payment_intent
            ),
        )


def stripe_responses(*, customer_details, billing_details, payment_method_details):
    session = obj({"id": "cs_test_1", "invoice": "in_test_1", "customer_details": customer_details})
    invoice_payments = obj(
        {"data": [{"payment": {"type": "payment_intent", "payment_intent": "pi_test_1"}}]}
    )
    payment_intent = obj(
        {
            "id": "pi_test_1",
            "latest_charge": {
                "id": "ch_test_1",
                "created": 1795999882,
                "billing_details": billing_details,
                "payment_method_details": payment_method_details,
                "balance_transaction": {
                    "id": "txn_test_1",
                    "amount": 900,
                    "fee": 56,
                    "net": 844,
                    "currency": "usd",
                    "available_on": 1796601600,
                },
            },
        }
    )
    return session, invoice_payments, payment_intent


def test_paid_checkout_session_becomes_payment_details_with_fee_and_net_from_the_balance_transaction():
    gateway = StripeGateway(
        client=StubStripeClient(
            *stripe_responses(
                customer_details={"name": "Priya Test", "email": "priya@example.com"},
                billing_details={"name": "Priya Test"},
                payment_method_details={"type": "card", "card": {"brand": "visa", "last4": "4242"}},
            )
        )
    )

    assert gateway.get_payment_details("cs_test_1") == PaymentDetails(
        session_id="cs_test_1",
        payment_intent_id="pi_test_1",
        customer_name="Priya Test",
        customer_email="priya@example.com",
        card_brand="visa",
        card_last4="4242",
        currency="usd",
        gross=900,
        fee=56,
        net=844,
        paid_at=1795999882,
        available_on=1796601600,
    )


def test_missing_optional_fields_become_none_instead_of_crashing():
    gateway = StripeGateway(
        client=StubStripeClient(
            *stripe_responses(
                customer_details=None,
                billing_details={"name": None},
                payment_method_details=None,
            )
        )
    )

    payment = gateway.get_payment_details("cs_test_1")

    assert (payment.customer_name, payment.customer_email) == (None, None)
    assert (payment.card_brand, payment.card_last4) == (None, None)
    assert (payment.gross, payment.fee, payment.net) == (900, 56, 844)
