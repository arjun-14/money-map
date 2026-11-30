"""Create the SafePlate product with its monthly ($9) and yearly ($90) prices in the Stripe sandbox.

Safe to re-run: it reuses an existing product tagged metadata.app=safeplate and any matching price.
The app reads plans straight from Stripe, so nothing is saved locally.
It also creates the "SafePlate time machine" test clock with three customers (skipped if it exists):
Ana pays monthly, Marco pays yearly, Lena pays monthly but her card is swapped for one that fails,
so her first renewal fails. A test clock holds at most 3 customers.
Uses SEED_STRIPE_API_KEY (a restricted key with Products, Prices, Customers, Subscriptions,
PaymentMethods and Test clocks write).
"""

import os

import stripe
from dotenv import load_dotenv

from api.gateway import CLOCK_NAME

# Yearly = 10 x monthly, i.e. "2 months free". Money is integer cents.
PLANS = [("month", 900), ("year", 9000)]

# Fixed start so every run begins at the same sandbox date: 2026-12-01 00:00 UTC.
CLOCK_START = 1796083200
# (name, plan interval, card). pm_card_chargeCustomerFail attaches fine but every charge is declined.
CUSTOMERS = [
    ("Ana", "month", "pm_card_visa"),
    ("Marco", "year", "pm_card_visa"),
    ("Lena", "month", "pm_card_visa"),
]
FAILING_CARD = "pm_card_chargeCustomerFail"


def main() -> None:
    load_dotenv()
    client = stripe.StripeClient(os.environ["SEED_STRIPE_API_KEY"])

    # list() is consistent right after a write; search() can lag by up to a minute.
    # Oldest match wins so repeated runs always pick the same product.
    active = client.v1.products.list(params={"active": True, "limit": 100})
    mine = [p for p in active.data if (p.metadata.to_dict() if p.metadata else {}).get("app") == "safeplate"]
    product = mine[-1] if mine else client.v1.products.create(
        params={
            "name": "SafePlate Pro",
            "description": "Allergen classifier for restaurant menus.",
            "metadata": {"app": "safeplate"},
        }
    )
    print(f"product {product.id}")

    existing = client.v1.prices.list(params={"product": product.id, "active": True, "limit": 100})
    price_ids: dict[str, str] = {}
    for interval, cents in PLANS:
        price = next(
            (
                p for p in existing.data
                if p.unit_amount == cents and p.currency == "usd"
                and p.recurring and p.recurring.interval == interval
            ),
            None,
        ) or client.v1.prices.create(
            params={
                "product": product.id,
                "unit_amount": cents,
                "currency": "usd",
                "recurring": {"interval": interval},
                "metadata": {"app": "safeplate"},
            }
        )
        print(f"price   {price.id}  (${cents / 100:.2f} / {interval})")
        price_ids[interval] = price.id

    seed_clock(client, price_ids)


def seed_clock(client, price_ids: dict[str, str]) -> None:
    clocks = client.v1.test_helpers.test_clocks.list(params={"limit": 100})
    existing = next((c for c in clocks.data if c.name == CLOCK_NAME), None)
    if existing:
        print(f"clock   {existing.id}  (already seeded)")
        return
    clock = client.v1.test_helpers.test_clocks.create(
        params={"frozen_time": CLOCK_START, "name": CLOCK_NAME}
    )
    print(f"clock   {clock.id}")
    for name, interval, card in CUSTOMERS:
        customer = client.v1.customers.create(
            params={
                "name": name,
                "email": f"{name.lower()}@example.com",
                "test_clock": clock.id,
                "payment_method": card,
                "invoice_settings": {"default_payment_method": card},
            }
        )
        client.v1.subscriptions.create(
            params={"customer": customer.id, "items": [{"price": price_ids[interval]}]}
        )
        if name == "Lena":
            # The first invoice was paid with a good card; from now on her card fails.
            failing = client.v1.payment_methods.attach(FAILING_CARD, params={"customer": customer.id})
            client.v1.customers.update(
                customer.id, params={"invoice_settings": {"default_payment_method": failing.id}}
            )
        print(f"customer {customer.id}  {name} ({interval})")


if __name__ == "__main__":
    main()
