"""StripeGateway turns Stripe's real response objects into PaymentDetails.

The stub client below stands in for Stripe's HTTP API only. It returns genuine stripe-python
objects (StripeObject), not dicts, because that difference is what broke the first real payment.
"""

from types import SimpleNamespace

from stripe import StripeObject

import pytest
import stripe

from api.gateway import (
    ClockInvoice,
    PaymentDetails,
    PaymentNotFound,
    Plan,
    PlanCatalog,
    StripeGateway,
)


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def _retrieve(session):
    def retrieve(session_id, params=None):
        if isinstance(session, Exception):
            raise session
        return session

    return retrieve


class StubStripeClient:
    def __init__(self, session, invoice_payments, payment_intent):
        self.v1 = SimpleNamespace(
            checkout=SimpleNamespace(sessions=SimpleNamespace(retrieve=_retrieve(session))),
            invoice_payments=SimpleNamespace(list=lambda params=None: invoice_payments),
            payment_intents=SimpleNamespace(
                retrieve=lambda intent_id, params=None: payment_intent
            ),
        )


MONTHLY_LINE_ITEMS = {"data": [{"price": {"id": "price_month_900", "recurring": {"interval": "month"}}}]}


def stripe_responses(
    *,
    customer_details,
    billing_details,
    payment_method_details,
    line_items=MONTHLY_LINE_ITEMS,
    payment_status="paid",
):
    session = obj(
        {
            "id": "cs_test_1",
            "invoice": "in_test_1",
            "payment_status": payment_status,
            "customer_details": customer_details,
            "line_items": line_items,
        }
    )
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
        interval="month",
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
                line_items=None,
            )
        )
    )

    payment = gateway.get_payment_details("cs_test_1")

    assert (payment.customer_name, payment.customer_email) == (None, None)
    assert (payment.card_brand, payment.card_last4) == (None, None)
    assert payment.interval is None
    assert (payment.gross, payment.fee, payment.net) == (900, 56, 844)


def test_a_session_that_was_not_paid_is_not_a_payment():
    gateway = StripeGateway(
        client=StubStripeClient(
            *stripe_responses(
                customer_details={"name": "Priya Test", "email": "priya@example.com"},
                billing_details={"name": "Priya Test"},
                payment_method_details=None,
                payment_status="unpaid",
            )
        )
    )

    with pytest.raises(PaymentNotFound):
        gateway.get_payment_details("cs_test_1")


def test_a_session_id_stripe_does_not_know_is_not_a_payment():
    unknown = stripe.InvalidRequestError(
        "No such checkout session: 'cs_test_nope'", param="session", code="resource_missing"
    )
    gateway = StripeGateway(client=StubStripeClient(unknown, None, None))

    with pytest.raises(PaymentNotFound):
        gateway.get_payment_details("cs_test_nope")


class StubCatalogClient:
    """Products newest first; prices filtered by the `active` flag, like Stripe's server does."""

    def __init__(self, products, prices_by_product):
        def list_products(params=None):
            wanted = (params or {}).get("active")
            return obj({"data": [p for p in products if wanted is None or p["active"] == wanted]})

        def list_prices(params=None):
            params = params or {}
            rows = prices_by_product.get(params.get("product"), [])
            wanted = params.get("active")
            return obj({"data": [p for p in rows if wanted is None or p["active"] == wanted]})

        self.v1 = SimpleNamespace(
            products=SimpleNamespace(list=list_products),
            prices=SimpleNamespace(list=list_prices),
        )


def price(price_id, amount, interval, active=True):
    return {
        "id": price_id,
        "active": active,
        "unit_amount": amount,
        "currency": "usd",
        "recurring": {"interval": interval} if interval else None,
        "type": "recurring" if interval else "one_time",
    }


def test_plans_are_the_active_recurring_prices_of_the_oldest_safeplate_product():
    products = [
        {"id": "prod_dup", "active": True, "name": "SafePlate Pro", "metadata": {"app": "safeplate"},
         "description": None},
        {"id": "prod_other", "active": True, "name": "Other thing", "metadata": {}, "description": None},
        {"id": "prod_old", "active": True, "name": "SafePlate Pro", "metadata": {"app": "safeplate"},
         "description": "Allergen classifier for restaurant menus."},
    ]
    prices = {
        "prod_old": [
            price("price_year_9000", 9000, "year"),
            price("price_one_time_500", 500, None),
            price("price_month_900", 900, "month"),
            price("price_month_1200_old", 1200, "month", active=False),
        ],
        "prod_dup": [price("price_dup_100", 100, "month")],
    }
    gateway = StripeGateway(client=StubCatalogClient(products, prices))

    catalog = gateway.list_plans()

    assert catalog == PlanCatalog(
        product_name="SafePlate Pro",
        product_description="Allergen classifier for restaurant menus.",
        plans=[
            Plan("price_year_9000", "year", 9000, "usd"),
            Plan("price_month_900", "month", 900, "usd"),
        ],
    )


def test_a_visitors_payment_says_whose_it_is_and_which_customer_and_subscription_it_made():
    session, invoice_payments, payment_intent = stripe_responses(
        customer_details={"name": "Priya Test", "email": "priya@example.com"},
        billing_details={"name": "Priya Test"},
        payment_method_details=None,
    )
    bought = obj({**session.to_dict(), "customer": "cus_1", "subscription": "sub_1", "metadata": {"session": "mm_abc"}})

    payment = StripeGateway(client=StubStripeClient(bought, invoice_payments, payment_intent)).get_payment_details("cs_test_1")

    assert (payment.session, payment.customer_id, payment.subscription_id) == ("mm_abc", "cus_1", "sub_1")
