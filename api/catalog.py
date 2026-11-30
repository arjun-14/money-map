from api.db import connect


def save_price(db_path: str, product_id: str, price_id: str) -> None:
    """Remember the seeded SafePlate price so Checkout knows what to sell."""
    con = connect(db_path)
    # One current price in this slice: replace, don't append, so a stale row can't win.
    con.execute("DELETE FROM prices")
    con.execute("INSERT INTO prices (price_id, product_id) VALUES (?, ?)", [price_id, product_id])
