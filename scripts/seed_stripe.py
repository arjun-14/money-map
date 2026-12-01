"""Create the SafePlate product with its monthly ($9) and yearly ($90) prices in the Stripe sandbox.

Safe to re-run: it reuses an existing product tagged metadata.app=safeplate and any matching price.
The app reads plans straight from Stripe, so nothing is saved locally.
Uses SEED_STRIPE_API_KEY (a restricted key with Products and Prices write).
Time machine customers and clocks are created per run by the API, not here.
"""

import os

import stripe
from dotenv import load_dotenv

from scripts.seed_flow import seed_flow

# Yearly = 10 x monthly, i.e. "2 months free". Money is integer cents.
PLANS = [("month", 900), ("year", 9000)]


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

    seed_flow(client)


if __name__ == "__main__":
    main()
