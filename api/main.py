from dataclasses import asdict

import stripe as stripe_lib
from fastapi import FastAPI, HTTPException, Request

from api.db import connect


def create_app(stripe, db_path: str, webhook_secret: str, web_url: str) -> FastAPI:
    app = FastAPI(title="Money Map API")
    con = connect(db_path)

    @app.post("/checkout")
    def checkout():
        row = con.execute(
            "SELECT price_id FROM prices ORDER BY created_at DESC LIMIT 1"
        ).fetchone()
        if row is None:
            raise HTTPException(
                status_code=503, detail="No price found. Run `make seed` first."
            )
        (price_id,) = row
        url = stripe.create_checkout_session(
            price_id=price_id,
            success_url=f"{web_url}/success?session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{web_url}/",
        )
        return {"url": url}

    @app.post("/webhooks/stripe")
    async def stripe_webhook(request: Request):
        raw_body = await request.body()  # signature is computed over the raw bytes
        try:
            event = stripe_lib.Webhook.construct_event(
                raw_body,
                request.headers.get("stripe-signature", ""),
                webhook_secret,
            )
        except (ValueError, stripe_lib.SignatureVerificationError):
            raise HTTPException(status_code=400, detail="Invalid webhook signature")
        seen = con.execute(
            "SELECT 1 FROM stripe_events WHERE event_id = ?", [event["id"]]
        ).fetchone()
        if seen:
            return {"received": True, "duplicate": True}
        if event["type"] != "checkout.session.completed":
            return {"received": True, "handled": False}
        session_id = event["data"]["object"]["id"]
        p = stripe.get_payment_details(session_id)
        con.execute(
            "INSERT OR REPLACE INTO payments VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            list(asdict(p).values()),
        )
        con.execute(
            "INSERT INTO stripe_events (event_id, type) VALUES (?, ?)",
            [event["id"], event["type"]],
        )
        return {"received": True}

    @app.get("/payments/by-session/{session_id}")
    def payment_by_session(session_id: str):
        row = con.execute(
            "SELECT * FROM payments WHERE session_id = ?", [session_id]
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="Payment not found")
        cols = [d[0] for d in con.description]
        return dict(zip(cols, row))

    return app
