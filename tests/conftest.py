import hashlib
import hmac
import json
import time

import pytest
from fastapi.testclient import TestClient

from api.gateway import PaymentDetails, PaymentNotFound, Plan, PlanCatalog, ProductNotSeeded
from api.main import create_app

WEBHOOK_SECRET = "whsec_test_secret"


class FakeStripe:
    """Stands in for Stripe's API only. Everything else in the app is real."""

    def __init__(self):
        self.payments: dict[str, PaymentDetails] = {}
        self.checkouts: list[dict] = []
        self.time_machine = None
        self.advanced_to: list[int] = []
        # Yearly listed first on purpose: the API, not Stripe's ordering, decides display order.
        self.catalog = PlanCatalog(
            product_name="SafePlate Pro",
            product_description="Allergen classifier for restaurant menus.",
            plans=[
                Plan(price_id="price_year_9000", interval="year", amount=9000, currency="usd"),
                Plan(price_id="price_month_900", interval="month", amount=900, currency="usd"),
            ],
        )

    def list_plans(self) -> PlanCatalog:
        if self.catalog is None:
            raise ProductNotSeeded()
        return self.catalog

    def get_time_machine(self):
        if self.time_machine is None:
            raise ProductNotSeeded()
        return self.time_machine

    def advance_clock(self, frozen_time: int) -> None:
        self.advanced_to.append(frozen_time)

    def create_checkout_session(self, price_id: str, success_url: str, cancel_url: str) -> str:
        self.checkouts.append(
            {"price_id": price_id, "success_url": success_url, "cancel_url": cancel_url}
        )
        return "https://checkout.stripe.test/c/pay/cs_test_abc"

    def get_payment_details(self, session_id: str) -> PaymentDetails:
        try:
            return self.payments[session_id]
        except KeyError:
            raise PaymentNotFound(session_id)


def sign(payload: bytes, secret: str = WEBHOOK_SECRET, timestamp: int | None = None) -> str:
    """Stripe's documented scheme: HMAC-SHA256 of '<timestamp>.<raw body>'."""
    t = timestamp or int(time.time())
    digest = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    return f"t={t},v1={digest}"


def completed_event(
    event_id: str, session_id: str, event_type: str = "checkout.session.completed"
) -> bytes:
    return json.dumps(
        {
            "id": event_id,
            "object": "event",
            "type": event_type,
            "data": {"object": {"id": session_id, "object": "checkout.session"}},
        }
    ).encode()


@pytest.fixture
def stripe_fake():
    return FakeStripe()


@pytest.fixture
def db_path(tmp_path):
    return str(tmp_path / "test.duckdb")


@pytest.fixture
def client(db_path, stripe_fake):
    app = create_app(
        stripe=stripe_fake,
        db_path=db_path,
        webhook_secret=WEBHOOK_SECRET,
        web_url="http://localhost:3000",
    )
    return TestClient(app)


def deliver(client, body: bytes, signature: str | None = None):
    return client.post(
        "/webhooks/stripe",
        content=body,
        headers={"stripe-signature": signature or sign(body), "content-type": "application/json"},
    )
