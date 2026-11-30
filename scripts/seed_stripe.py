"""Create the SafePlate product and $9/month price in the Stripe sandbox.

Safe to re-run: it looks for an existing product tagged metadata.app=safeplate first.
Uses SEED_STRIPE_API_KEY (a restricted key with Products + Prices write only).
"""

import os
import sys

import stripe
from dotenv import load_dotenv

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from api.catalog import save_price  # noqa: E402

PRICE_CENTS = 900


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

    prices = client.v1.prices.list(params={"product": product.id, "active": True, "limit": 10})
    price = next(
        (
            p for p in prices.data
            if p.unit_amount == PRICE_CENTS and p.currency == "usd"
            and p.recurring and p.recurring.interval == "month"
        ),
        None,
    ) or client.v1.prices.create(
        params={
            "product": product.id,
            "unit_amount": PRICE_CENTS,
            "currency": "usd",
            "recurring": {"interval": "month"},
            "metadata": {"app": "safeplate"},
        }
    )

    save_price(os.environ.get("DB_PATH", "data/moneymap.duckdb"), product.id, price.id)
    print(f"product {product.id}\nprice   {price.id}  ($9.00 / month)")


if __name__ == "__main__":
    main()
