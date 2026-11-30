from dataclasses import dataclass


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
    gross: int
    fee: int
    net: int
    paid_at: int  # unix seconds
    available_on: int  # unix seconds


class StripeGateway:
    """The only code that talks to Stripe's API. Tests replace it with a fake."""

    def __init__(self, api_key: str):
        import stripe

        self._stripe = stripe
        self._client = stripe.StripeClient(api_key)

    def create_checkout_session(self, price_id: str, success_url: str, cancel_url: str) -> str:
        session = self._client.checkout.sessions.create(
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
        session = self._client.checkout.sessions.retrieve(session_id)
        payments = self._client.invoice_payments.list(
            params={"invoice": session.invoice, "limit": 1}
        )
        payment_intent_id = payments.data[0].payment.payment_intent
        intent = self._client.payment_intents.retrieve(
            payment_intent_id, params={"expand": ["latest_charge.balance_transaction"]}
        )
        charge = intent.latest_charge
        txn = charge.balance_transaction
        card = (charge.payment_method_details or {}).get("card") or {}
        details = session.customer_details
        return PaymentDetails(
            session_id=session.id,
            payment_intent_id=intent.id,
            customer_name=(details.name if details else None) or charge.billing_details.name,
            customer_email=details.email if details else None,
            card_brand=card.get("brand"),
            card_last4=card.get("last4"),
            currency=txn.currency,
            gross=txn.amount,
            fee=txn.fee,
            net=txn.net,
            paid_at=charge.created,
            available_on=txn.available_on,
        )
