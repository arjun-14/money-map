import threading
from dataclasses import asdict

import stripe as stripe_lib
from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel

from api.db import connect
from api.runs import RunStore, Scenario, new_run_id, play_year
from api.gateway import PaymentNotFound, ProductNotSeeded
from api.upgrades import (
    FIRST_DAY, LAST_DAY, AlreadyUpgraded, UpgradeStore, confirm_upgrade, new_upgrade_id, proration_date, public,
)


class CheckoutRequest(BaseModel):
    price_id: str


class ConfirmUpgradeRequest(BaseModel):
    day: int


def create_app(stripe, db_path: str, webhook_secret: str, web_url: str, run_executor=None) -> FastAPI:
    app = FastAPI(title="Money Map API")
    web_url = web_url.rstrip("/")  # a URL pasted into a dashboard often ends in "/"
    con = connect(db_path)
    runs = RunStore(con)  # takes a cursor per call: runs are written from a background thread
    runs.mark_interrupted_runs_stalled()
    upgrades = UpgradeStore(con)
    start_lock = threading.Lock()
    upgrade_lock = threading.Lock()
    # Runs take minutes, so they play in a thread. Tests pass an executor that plays inline.
    run_executor = run_executor or (lambda job: threading.Thread(target=job, daemon=True).start())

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

    @app.post("/time-machine/runs")
    def start_run(body: Scenario):
        scenario = body.model_dump()
        run_id = new_run_id()
        with start_lock:  # check and create together, so two quick clicks cannot both start
            if runs.active_run_id():
                raise HTTPException(status_code=409, detail="A year is already running. Wait for it to finish.")
            previous = runs.last_run_id()
            runs.create(run_id, scenario)
        if previous:
            stripe.delete_run_clocks(previous)  # Deleting a clock deletes its customers too
        run_executor(lambda: play_year(stripe, runs, run_id, scenario))
        return {"run_id": run_id}

    @app.get("/time-machine/runs/latest")
    def latest_run():
        run_id = runs.last_run_id()
        if run_id is None:
            raise HTTPException(status_code=404, detail="Nothing played yet")
        return runs.get(run_id)

    @app.get("/time-machine/runs/{run_id}")
    def get_run(run_id: str):
        run = runs.get(run_id)
        if run is None:
            raise HTTPException(status_code=404, detail="Run not found")
        return run

    def load_upgrade(upgrade_id: str) -> dict:
        upgrade = upgrades.get(upgrade_id)
        if upgrade is None:
            raise HTTPException(status_code=404, detail="Upgrade not found")
        return upgrade

    def checked_day(day: int) -> int:
        if not FIRST_DAY <= day <= LAST_DAY:
            raise HTTPException(status_code=422, detail=f"Pick a day from December {FIRST_DAY} to {LAST_DAY}.")
        return day

    @app.post("/upgrades")
    def start_upgrade():
        """Set up one monthly customer on a fresh test clock. Replaces the previous demo."""
        stripe.delete_upgrade_clocks()
        upgrade_id = new_upgrade_id()
        upgrades.create(upgrade_id, stripe.create_upgrade_customer(upgrade_id))
        return public(upgrades.get(upgrade_id))

    @app.get("/upgrades/latest")
    def latest_upgrade():
        upgrade_id = upgrades.last_id()
        if upgrade_id is None:
            raise HTTPException(status_code=404, detail="No upgrade set up yet")
        return public(upgrades.get(upgrade_id))

    @app.get("/upgrades/{upgrade_id}/preview")
    def preview_upgrade(upgrade_id: str, day: int):
        upgrade = load_upgrade(upgrade_id)
        if upgrade["status"] != "ready":
            raise HTTPException(status_code=409, detail="This customer already upgraded.")
        return asdict(stripe.preview_upgrade(upgrade["setup"], proration_date(checked_day(day))))

    @app.post("/upgrades/{upgrade_id}/confirm")
    def confirm_upgrade_route(upgrade_id: str, body: ConfirmUpgradeRequest):
        day = checked_day(body.day)
        with upgrade_lock:  # two quick clicks must not both change the plan
            upgrade = load_upgrade(upgrade_id)
            try:
                result = confirm_upgrade(stripe, upgrades, upgrade, day)
            except AlreadyUpgraded:
                raise HTTPException(status_code=409, detail="This customer already upgraded.")
        return {**public(load_upgrade(upgrade_id)), "result": result}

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
