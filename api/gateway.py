from dataclasses import dataclass

from stripe import InvalidRequestError


class PaymentNotFound(Exception):
    """No paid Checkout Session with that id exists in Stripe."""


class ProductNotSeeded(Exception):
    """No active product tagged metadata.app=safeplate. Run `make seed`."""


@dataclass(frozen=True)
class PaymentDetails:
    """One paid Checkout Session, flattened from Stripe's objects.

    Money is integer minor units (cents) plus a currency code.
    gross/fee/net come straight from the balance transaction.
    """

    session_id: str
    payment_intent_id: str
    customer_name: str | None
    customer_email: str | None
    card_brand: str | None
    card_last4: str | None
    currency: str
    interval: str | None  # "month" or "year"
    gross: int
    fee: int
    net: int
    paid_at: int  # unix seconds
    available_on: int  # unix seconds


@dataclass(frozen=True)
class Plan:
    """One recurring Stripe Price of the SafePlate product."""

    price_id: str
    interval: str  # "month" or "year"
    amount: int  # minor units (cents)
    currency: str


@dataclass(frozen=True)
class PlanCatalog:
    product_name: str
    product_description: str | None
    plans: list[Plan]


@dataclass(frozen=True)
class ClockInvoice:
    """One invoice of a test clock customer. Money is integer cents."""

    invoice_id: str
    amount: int
    currency: str
    status: str
    billed_at: int  # unix seconds, on the sandbox clock
    attempt_count: int
    next_attempt_at: int | None


@dataclass(frozen=True)
class ClockCustomer:
    name: str
    interval: str  # "month" or "year"
    invoices: list[ClockInvoice]
    subscription_status: str | None = None  # e.g. "active", or "canceled" once Stripe gives up on a card


@dataclass(frozen=True)
class TimeMachine:
    clock_time: int  # unix seconds, the sandbox's "now"
    advancing: bool
    customers: list[ClockCustomer]


CLOCK_NAME = "SafePlate time machine"


def _clock_invoice(invoice) -> ClockInvoice:
    # An open invoice that has already been tried is a failed payment Stripe will retry.
    failed = invoice.status == "open" and invoice.attempt_count > 0
    return ClockInvoice(
        invoice_id=invoice.id,
        amount=invoice.amount_due,
        currency=invoice.currency,
        status="failed" if failed else invoice.status,
        billed_at=invoice.created,
        attempt_count=invoice.attempt_count,
        next_attempt_at=invoice.next_payment_attempt,
    )


class StripeGateway:
    """The only code that talks to Stripe's API. Tests replace it with a fake."""

    def __init__(self, api_key: str | None = None, client=None):
        if client is None:
            import stripe

            client = stripe.StripeClient(api_key)
        self._client = client

    def list_plans(self) -> PlanCatalog:
        """SafePlate's active recurring prices, read live from Stripe."""
        # list() is consistent right after a write; search() can lag. Oldest match wins, as in the seed script.
        products = self._client.v1.products.list(params={"active": True, "limit": 100})
        mine = [
            p for p in products.data
            if (p.metadata.to_dict() if p.metadata else {}).get("app") == "safeplate"
        ]
        if not mine:
            raise ProductNotSeeded()
        product = mine[-1]
        prices = self._client.v1.prices.list(
            params={"product": product.id, "active": True, "limit": 100}
        )
        plans = [
            Plan(price_id=p.id, interval=p.recurring.interval, amount=p.unit_amount, currency=p.currency)
            for p in prices.data
            if getattr(p, "recurring", None)
        ]
        return PlanCatalog(
            product_name=product.name,
            product_description=getattr(product, "description", None),
            plans=plans,
        )

    def _find_clock(self):
        clocks = self._client.v1.test_helpers.test_clocks.list(params={"limit": 100})
        mine = [c for c in clocks.data if c.name == CLOCK_NAME]
        if not mine:
            raise ProductNotSeeded()
        return mine[0]

    def get_time_machine(self) -> TimeMachine:
        """The SafePlate test clock, its customers, and every invoice each one has had."""
        clock = self._find_clock()
        customers = self._client.v1.customers.list(
            params={"test_clock": clock.id, "limit": 100}
        )
        result = []
        # Stripe lists newest first; show them in the order they were created.
        for customer in reversed(customers.data):
            subs = self._client.v1.subscriptions.list(
                params={"customer": customer.id, "status": "all", "limit": 1}
            )
            recurring = subs.data[0].items.data[0].price.recurring if subs.data else None
            invoices = self._client.v1.invoices.list(
                params={"customer": customer.id, "limit": 100}
            )
            result.append(
                ClockCustomer(
                    name=customer.name,
                    interval=getattr(recurring, "interval", None),
                    subscription_status=getattr(subs.data[0], "status", None) if subs.data else None,
                    invoices=sorted(
                        (_clock_invoice(i) for i in invoices.data), key=lambda i: i.billed_at
                    ),
                )
            )
        return TimeMachine(
            clock_time=clock.frozen_time,
            advancing=clock.status == "advancing",
            customers=result,
        )

    def advance_clock(self, frozen_time: int) -> None:
        clock = self._find_clock()
        self._client.v1.test_helpers.test_clocks.advance(
            clock.id, params={"frozen_time": frozen_time}
        )

    def create_checkout_session(self, price_id: str, success_url: str, cancel_url: str) -> str:
        session = self._client.v1.checkout.sessions.create(
            params={
                "mode": "subscription",
                "line_items": [{"price": price_id, "quantity": 1}],
                "success_url": success_url,
                "cancel_url": cancel_url,
            }
        )
        return session.url

    def get_payment_details(self, session_id: str) -> PaymentDetails:
        """Follow session -> invoice -> payment -> charge -> balance transaction."""
        try:
            session = self._client.v1.checkout.sessions.retrieve(
                session_id, params={"expand": ["line_items"]}
            )
        except InvalidRequestError as e:
            if getattr(e, "code", None) == "resource_missing":
                raise PaymentNotFound(session_id) from e
            raise
        if getattr(session, "payment_status", None) != "paid":
            raise PaymentNotFound(session_id)
        payments = self._client.v1.invoice_payments.list(
            params={"invoice": session.invoice, "limit": 1}
        )
        payment_intent_id = payments.data[0].payment.payment_intent
        intent = self._client.v1.payment_intents.retrieve(
            payment_intent_id, params={"expand": ["latest_charge.balance_transaction"]}
        )
        charge = intent.latest_charge
        txn = charge.balance_transaction
        # Stripe SDK objects are not dicts: read with attributes, tolerate absent ones.
        card = getattr(getattr(charge, "payment_method_details", None), "card", None)
        details = getattr(session, "customer_details", None)
        billing = getattr(charge, "billing_details", None)
        line_items = getattr(getattr(session, "line_items", None), "data", None) or []
        recurring = getattr(getattr(line_items[0], "price", None), "recurring", None) if line_items else None
        return PaymentDetails(
            session_id=session.id,
            payment_intent_id=intent.id,
            customer_name=getattr(details, "name", None) or getattr(billing, "name", None),
            customer_email=getattr(details, "email", None),
            card_brand=getattr(card, "brand", None),
            card_last4=getattr(card, "last4", None),
            currency=txn.currency,
            interval=getattr(recurring, "interval", None),
            gross=txn.amount,
            fee=txn.fee,
            net=txn.net,
            paid_at=charge.created,
            available_on=txn.available_on,
        )
