import calendar
from dataclasses import asdict
from datetime import datetime, timedelta, timezone

import stripe as stripe_lib
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from api.db import connect
from api.gateway import PaymentNotFound, ProductNotSeeded


class CheckoutRequest(BaseModel):
    price_id: str


def add_one_month(moment: datetime) -> datetime:
    """Same day next month, clamped to the month's last day (Jan 31 -> Feb 28)."""
    year, month = (moment.year + 1, 1) if moment.month == 12 else (moment.year, moment.month + 1)
    last_day = calendar.monthrange(year, month)[1]
    return moment.replace(year=year, month=month, day=min(moment.day, last_day))


def create_app(stripe, db_path: str, webhook_secret: str, web_url: str) -> FastAPI:
    app = FastAPI(title="Money Map API")
    web_url = web_url.rstrip("/")  # a URL pasted into a dashboard often ends in "/"
    con = connect(db_path)

    def save_payment(p) -> None:
        values = asdict(p)
        columns = ", ".join(values)
        placeholders = ", ".join("?" for _ in values)
        con.execute(
            f"INSERT OR REPLACE INTO payments ({columns}) VALUES ({placeholders})",
            list(values.values()),
        )

    def load_plans():
        try:
            return stripe.list_plans()
        except ProductNotSeeded:
            raise HTTPException(
                status_code=503, detail="No SafePlate product in Stripe. Run `make seed` first."
            )

    def load_time_machine():
        try:
            return stripe.get_time_machine()
        except ProductNotSeeded:
            raise HTTPException(
                status_code=503, detail="No SafePlate time machine in Stripe. Run `make seed` first."
            )

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.get("/plans")
    def plans():
        catalog = load_plans()
        order = {"month": 0, "year": 1}
        ordered = sorted(catalog.plans, key=lambda p: order.get(p.interval, 99))
        return {
            "product": {
                "name": catalog.product_name,
                "description": catalog.product_description,
            },
            "plans": [asdict(p) for p in ordered],
        }

    @app.get("/time-machine")
    def time_machine():
        return asdict(load_time_machine())

    @app.post("/time-machine/advance")
    def advance_time_machine():
        current = load_time_machine()
        if current.advancing:
            raise HTTPException(status_code=409, detail="The clock is still advancing. Try again in a moment.")
        now = datetime.fromtimestamp(current.clock_time, tz=timezone.utc)
        midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
        # Stripe finalizes and charges a renewal invoice about an hour after creating it,
        # so stop one hour past midnight: the new invoice is paid (or fails) before we look.
        target = add_one_month(midnight) + timedelta(hours=1)
        stripe.advance_clock(int(target.timestamp()))
        return {"ok": True}

    @app.post("/checkout")
    def checkout(body: CheckoutRequest):
        if body.price_id not in {p.price_id for p in load_plans().plans}:
            raise HTTPException(status_code=400, detail="Not a SafePlate plan.")
        url = stripe.create_checkout_session(
            price_id=body.price_id,
            success_url=f"{web_url}/success?session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{web_url}/pricing",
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
        save_payment(p)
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
            # Not saved yet (webhook still on its way, or the host's disk was wiped):
            # ask Stripe, which is the source of truth, and keep the answer.
            try:
                save_payment(stripe.get_payment_details(session_id))
            except PaymentNotFound:
                raise HTTPException(status_code=404, detail="Payment not found")
            row = con.execute(
                "SELECT * FROM payments WHERE session_id = ?", [session_id]
            ).fetchone()
        cols = [d[0] for d in con.description]
        return dict(zip(cols, row))

    return app
