import hmac
import threading
import time
from dataclasses import asdict, replace

import stripe as stripe_lib
from fastapi import Depends, FastAPI, HTTPException, Request
from pydantic import BaseModel, Field, StrictInt, ValidationError

import re

from api.cleanup import cleanup_expired, remove_visitor
from api.db import connect
from api.first_customer import FirstCustomer, FirstCustomerStore
from api.limits import Limiter
from api.flow import STEPS, FlowStore, build_models
from api.ingest import Year, ingest, is_copied, save_copied_year
from api.metrics import MetricsStore
from api.playground import PlaygroundStore
from api.runs import MONTHS, Lane, RunStore, Scenario, new_run_id, period_start, play_first_year, play_year
from api.gateway import PaymentNotFound, ProductNotSeeded
from api.upgrades import (
    FIRST_DAY, LAST_DAY, AlreadyUpgraded, UpgradeStore, confirm_upgrade, new_upgrade_id, proration_date, public,
)


SESSION_COOKIE = "mm_session"
SESSION_FORMAT = re.compile(r"mm_[A-Za-z0-9]{22}")
NOTHING_TO_SHOW = "no-year"  # not a session id, so no saved row matches it


class AppRequest(BaseModel):
    """A visitor's own app: a name, a monthly price in whole dollars, and an optional yearly plan at 10x."""

    name: str = Field(min_length=1, max_length=30)
    month: StrictInt = Field(ge=500, le=2000, multiple_of=100)
    yearly: bool = True


def current_session(request: Request) -> str | None:
    """Who is asking. No cookie means the SafePlate demo; a cookie must look like an id we minted."""
    value = request.cookies.get(SESSION_COOKIE)
    if value is None:
        return None
    if not SESSION_FORMAT.fullmatch(value):
        raise HTTPException(status_code=400, detail="That session id is not valid.")
    return value


class CheckoutRequest(BaseModel):
    price_id: str


class PricesRequest(BaseModel):
    """What the playground sliders can reach: whole dollars, $5 to $20 a month and $50 to $200 a year."""

    month: StrictInt = Field(ge=500, le=2000, multiple_of=100)
    year: StrictInt = Field(ge=5000, le=20000, multiple_of=100)


SEEDED_PRICES = {"month": 900, "year": 9000}  # what `make seed` creates


class ConfirmUpgradeRequest(BaseModel):
    day: int


def create_app(
    stripe, db_path: str, webhook_secret: str, web_url: str, run_executor=None, refresh_on_start: bool = False,
    price_changes_per_hour: int = 10, now=time.time, apps_per_day: int = 3, runs_per_hour: int = 3,
    max_live_apps: int = 25, cleanup_token: str | None = None,
) -> FastAPI:
    app = FastAPI(title="Money Map API")
    # What one visitor may create, counted per visitor (SafePlate's price changes share one allowance).
    app_limit = Limiter(apps_per_day, 24 * 3600, now)
    price_limit = Limiter(price_changes_per_hour, 3600, now)
    run_limit = Limiter(runs_per_hour, 3600, now)
    checkout_limit = Limiter(20, 3600, now)  # each visitor checkout makes a clock and a customer in Stripe
    web_url = web_url.rstrip("/")  # a URL pasted into a dashboard often ends in "/"
    con = connect(db_path)
    app.state.con = con  # so tests can close it: every open DuckDB file keeps its own worker threads
    runs = RunStore(con)  # takes a cursor per call: runs are written from a background thread
    runs.mark_interrupted_runs_stalled()
    first_customers = FirstCustomerStore(con)
    upgrades = UpgradeStore(con)
    flow = FlowStore(con)
    metrics = MetricsStore(con)
    playground = PlaygroundStore(con)
    ingest_lock = threading.Lock()
    start_lock = threading.Lock()
    upgrade_lock = threading.Lock()
    payment_lock = threading.Lock()  # the webhook and the success page often record the same payment at once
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

    def record_payment(p) -> None:
        """Keep a paid checkout. A visitor's also claims its customer's charges and makes them the first customer."""
        if p.session and not SESSION_FORMAT.fullmatch(p.session):
            p = replace(p, session=None)
        with payment_lock:
            if p.session and p.customer_id:
                keep_first_customer(p)
            save_payment(p)  # last: a saved payment is never looked up again, so everything else must have worked

    def keep_first_customer(p) -> None:
        runs.remember_customers(p.session, [p.customer_id])
        clock = stripe.read_first_customer(p.customer_id)
        if clock is None:  # already replaced by a newer payment, so a late event changes nothing
            return
        replaced = first_customers.get(p.session)
        first_customers.save(FirstCustomer(p.session, p.customer_id, clock.clock_id, p.subscription_id, clock.anchor))
        # The one they replace, and any checkout opened earlier and never paid.
        stripe.delete_older_first_clocks(p.session, clock.clock_id)
        if replaced and replaced.customer_id != p.customer_id:
            runs.forget_customer(replaced.customer_id)

    def load_plans(session: str | None = None):
        try:
            return stripe.list_plans(session) if session else stripe.list_plans()
        except ProductNotSeeded:
            if session:
                raise HTTPException(status_code=404, detail="You have not created an app yet.")
            raise HTTPException(
                status_code=503, detail="No SafePlate product in Stripe. Run `make seed` first."
            )

    @app.get("/health")
    def health():
        return {"ok": True}

    @app.get("/plans")
    def plans(session: str | None = Depends(current_session)):
        catalog = load_plans(session)
        order = {"month": 0, "year": 1}
        ordered = sorted(catalog.plans, key=lambda p: order.get(p.interval, 99))
        body = {
            "product": {
                "name": catalog.product_name,
                "description": catalog.product_description,
            },
            "plans": [asdict(p) for p in ordered],
        }
        if session:  # so the playground can offer "restore" for an app whose first prices were not $9 and $90
            body["original"] = stripe.original_prices(session)
        return body

    @app.post("/apps")
    def create_visitor_app(body: AppRequest, session: str | None = Depends(current_session)):
        if session is None:
            raise HTTPException(status_code=400, detail="Missing session.")
        name = body.name.strip()
        if not name:
            raise HTTPException(status_code=422, detail="Give your app a name.")
        try:  # expired apps make room first; a Stripe hiccup must never stop someone creating theirs
            cleanup_expired(stripe, con.cursor(), now())
        except Exception as e:  # noqa: BLE001
            print(f"Could not clear expired apps: {e}")
        live = {a.session for a in stripe.list_visitor_apps()}
        if session not in live and len(live) >= max_live_apps:
            raise HTTPException(
                status_code=503, detail="The sandbox is full of other people's apps right now. Try again in a while."
            )
        if not app_limit.hit(session):
            raise HTTPException(status_code=429, detail="You have made enough apps for today. Try again tomorrow.")
        if session in live:  # one app per visitor: a new one starts fresh, so the old one goes first
            remove_visitor(stripe, con.cursor(), session)
        try:
            catalog = stripe.create_app(session, name, body.month, body.yearly)
        except stripe_lib.PermissionError:
            raise HTTPException(
                status_code=502,
                detail="The API's Stripe key cannot create apps. Give it Products (write) and Prices (write) in the Stripe Dashboard.",
            )
        return {"product": {"name": catalog.product_name}, "plans": [asdict(p) for p in catalog.plans]}

    @app.post("/admin/cleanup")
    def admin_cleanup(request: Request):
        """The nightly job's door. Closed unless a token is configured and sent."""
        given = request.headers.get("authorization", "")
        if not cleanup_token or not hmac.compare_digest(given, f"Bearer {cleanup_token}"):
            raise HTTPException(status_code=401, detail="Not allowed.")
        with ingest_lock:
            removed = cleanup_expired(stripe, con.cursor(), now())
            if removed:
                build_models(db_path)  # so no stale numbers outlive the rows they were built from
        return {"removed": len(removed)}

    def set_prices(month: int, year: int, session: str | None = None):
        try:
            if session:
                if session not in {a.session for a in stripe.list_visitor_apps()}:
                    raise HTTPException(status_code=404, detail="You have not created an app yet.")
                return stripe.set_prices(month=month, year=year, session=session)
            return stripe.set_prices(month=month, year=year)
        except stripe_lib.PermissionError:
            raise HTTPException(
                status_code=502,
                detail="The API's Stripe key cannot change prices. Give it Prices (write) in the Stripe Dashboard.",
            )
        except ProductNotSeeded:
            raise HTTPException(status_code=503, detail="No SafePlate product in Stripe. Run `make seed` first.")

    @app.post("/prices")
    def change_prices(body: PricesRequest, session: str | None = Depends(current_session)):
        """Make these the live plans: Stripe makes a new Price and archives the old one. Anyone can press it, so it is limited."""
        if not price_limit.hit(session or ""):
            raise HTTPException(status_code=429, detail="Too many price changes this hour. Try again later.")
        return {"plans": [asdict(p) for p in set_prices(body.month, body.year, session).plans]}

    @app.post("/prices/restore")
    def restore_prices(session: str | None = Depends(current_session)):
        """Back to the seeded $9 and $90, or the prices the visitor's app began with. Never limited: it only
        switches an archived price back on."""
        if not session:
            return {"plans": [asdict(p) for p in set_prices(**SEEDED_PRICES).plans]}
        original = stripe.original_prices(session) if session in {a.session for a in stripe.list_visitor_apps()} else None
        if original is None:
            raise HTTPException(status_code=404, detail="You have not created an app yet.")
        year = original["year"] or original["month"] * 10
        return {"plans": [asdict(p) for p in set_prices(original["month"], year, session).plans]}

    def paid_first(session: str | None) -> tuple[FirstCustomer, dict] | None:
        """The visitor's first customer with their real checkout invoice, as it was saved when they paid.
        A lane's name is at most 30 characters."""
        first = first_customers.get(session) if session else None
        if first is None:
            return None
        row = con.cursor().execute(
            "SELECT customer_name, interval, gross, fee, net, currency FROM payments WHERE subscription_id = ?",
            [first.subscription_id],
        ).fetchone()
        if row is None:  # still being recorded
            return None
        name, interval, amount, fee, net, currency = row
        name = (name or "").strip()[:30] or "First customer"
        payment = {"name": name, "interval": interval, "amount": amount, "fee": fee, "net": net, "currency": currency}
        return first, payment

    def periods_of(first: FirstCustomer) -> list[int]:
        return [period_start(first.anchor, n) for n in range(MONTHS)]

    @app.get("/time-machine/first-customer")
    def first_customer(session: str | None = Depends(current_session)):
        found = paid_first(session)
        if found is None:
            raise HTTPException(status_code=404, detail="Pay your first dollar first.")
        first, payment = found
        return {**payment, "periods": periods_of(first)}

    def play_then_refresh(play, session: str | None) -> None:
        def job() -> None:
            play()
            # The ledger screens read a copy of Stripe's data. Take a fresh copy now, or they show the year half played.
            try:
                refresh_flow(session)
            except Exception as e:
                print(f"Could not refresh after a run: {e}. Use POST /ingest to try again.")

        run_executor(job)

    def refuse_if_running(session: str | None) -> None:
        if runs.active_run_id(session):
            raise HTTPException(status_code=409, detail="A year is already running. Wait for it to finish.")

    def refuse_over_limit(session: str) -> None:
        if not run_limit.hit(session):
            raise HTTPException(status_code=429, detail="That is enough years for now. Try again in a while.")

    def year_lanes(body: Scenario, payer: dict, session: str) -> list[Lane]:
        """The lanes to play. Who paid is not the browser's to say; everyone else is checked before anything is made."""
        try:
            checkout = Lane.model_validate(
                {**body.lanes[0].model_dump(), "name": payer["name"], "interval": payer["interval"], "join_period": 0}
            )
        except ValidationError as e:
            raise HTTPException(status_code=422, detail=e.errors()[0]["msg"])
        added = [lane.model_copy(update={"name": lane.name.strip()}) for lane in body.lanes[1:]]
        lanes = [checkout, *added]
        refusal = None
        if any(not lane.name for lane in added):
            refusal = "Every customer needs a name."
        elif len({lane.name.casefold() for lane in lanes}) != len(lanes):
            refusal = "Customers need different names, so you can tell them apart."
        elif any(lane.interval == "year" for lane in added) and not any(
            p.interval == "year" for p in load_plans(session).plans
        ):
            refusal = "Your app has no yearly plan, so everyone added pays monthly."
        if refusal:
            raise HTTPException(status_code=422, detail=refusal)
        return lanes

    def start_first_year(body: Scenario, session: str) -> dict:
        """One year per first customer, because their clock only moves forward: a finished one is handed
        back to be replayed, and one that stopped is picked up with the events it started with."""
        found = paid_first(session)
        if found is None:
            raise HTTPException(status_code=409, detail="Pay your first dollar first.")
        first, payer = found
        lanes = year_lanes(body, payer, session)
        with start_lock:
            refuse_if_running(session)
            run_id = runs.last_run_id(session, first.customer_id)
            if run_id and runs.get(run_id)["status"] == "done":
                return {"run_id": run_id}
            refuse_over_limit(session)
            if run_id:
                runs.reopen(run_id)
            else:
                run_id = new_run_id()
                runs.create(run_id, {"lanes": [l.model_dump() for l in lanes]}, session, first.customer_id)
        scenario = runs.scenario_of(run_id)
        play_then_refresh(lambda: play_first_year(stripe, runs, run_id, scenario, first), session)
        return {"run_id": run_id}

    @app.post("/time-machine/runs")
    def start_run(body: Scenario, session: str | None = Depends(current_session)):
        if session:
            return start_first_year(body, session)
        if len(body.lanes) != 3:
            raise HTTPException(status_code=422, detail="SafePlate's year has three customers.")
        scenario = body.model_dump()
        run_id = new_run_id()
        with start_lock:  # check and create together, so two quick clicks cannot both start
            refuse_if_running(None)
            previous = runs.last_run_id()
            runs.create(run_id, scenario)
        if previous:
            stripe.delete_run_clocks(previous)  # Deleting a clock deletes its customers too
        play_then_refresh(lambda: play_year(stripe, runs, run_id, scenario), None)
        return {"run_id": run_id}

    def shown_run(run_id: str | None, session: str | None) -> dict | None:
        """A run as its owner sees it. A visitor's belongs to their current first customer: an older one's is gone."""
        if run_id is None or runs.session_of(run_id) != session:
            return None
        if not session:
            return runs.get(run_id)
        first = first_customers.get(session)
        if first is None or runs.first_customer_of(run_id) != first.customer_id:
            return None
        return {**runs.get(run_id), "periods": periods_of(first)}

    @app.get("/time-machine/runs/latest")
    def latest_run(session: str | None = Depends(current_session)):
        if session:
            first = first_customers.get(session)
            run_id = runs.last_run_id(session, first.customer_id) if first else None
        else:
            run_id = runs.last_run_id()
        run = shown_run(run_id, session)
        if run is None:
            raise HTTPException(status_code=404, detail="Nothing played yet")
        return run

    @app.get("/time-machine/runs/{run_id}")
    def get_run(run_id: str, session: str | None = Depends(current_session)):
        run = shown_run(run_id, session)
        if run is None:  # someone else's run reads as missing
            raise HTTPException(status_code=404, detail="Run not found")
        return run

    def load_upgrade(upgrade_id: str, session: str | None) -> dict:
        upgrade = upgrades.get(upgrade_id)
        if upgrade is None or upgrade["setup"].session != session:  # someone else's reads as missing
            raise HTTPException(status_code=404, detail="Upgrade not found")
        return upgrade

    def checked_day(day: int) -> int:
        if not FIRST_DAY <= day <= LAST_DAY:
            raise HTTPException(status_code=422, detail=f"Pick a day from December {FIRST_DAY} to {LAST_DAY}.")
        return day

    @app.post("/upgrades")
    def start_upgrade(session: str | None = Depends(current_session)):
        """Set up one monthly customer on a fresh test clock. Replaces the previous demo."""
        if session:
            # The demo moves a monthly customer to the yearly plan, so the app needs both.
            if not any(p.interval == "year" for p in load_plans(session).plans):
                raise HTTPException(
                    status_code=409, detail="An upgrade needs a yearly plan, and your app only has a monthly one."
                )
        stripe.delete_upgrade_clocks(session) if session else stripe.delete_upgrade_clocks()
        upgrade_id = new_upgrade_id()
        found = paid_first(session)
        named = {"name": found[1]["name"]} if found else {}  # the visitor's first customer, once there is one
        setup = (
            stripe.create_upgrade_customer(upgrade_id, session, **named) if session
            else stripe.create_upgrade_customer(upgrade_id)
        )
        if session and setup.session != session:
            setup = replace(setup, session=session)
        upgrades.create(upgrade_id, setup)
        if session:
            runs.remember_customers(session, [setup.customer_id])
        return public(upgrades.get(upgrade_id))

    @app.get("/upgrades/latest")
    def latest_upgrade(session: str | None = Depends(current_session)):
        upgrade_id = upgrades.last_id(session)
        if upgrade_id is None:
            raise HTTPException(status_code=404, detail="No upgrade set up yet")
        return public(upgrades.get(upgrade_id))

    @app.get("/upgrades/{upgrade_id}/preview")
    def preview_upgrade(upgrade_id: str, day: int, session: str | None = Depends(current_session)):
        upgrade = load_upgrade(upgrade_id, session)
        if upgrade["status"] != "ready":
            raise HTTPException(status_code=409, detail="This customer already upgraded.")
        return asdict(stripe.preview_upgrade(upgrade["setup"], proration_date(checked_day(day))))

    @app.post("/upgrades/{upgrade_id}/confirm")
    def confirm_upgrade_route(upgrade_id: str, body: ConfirmUpgradeRequest, session: str | None = Depends(current_session)):
        day = checked_day(body.day)
        with upgrade_lock:  # two quick clicks must not both change the plan
            upgrade = load_upgrade(upgrade_id, session)
            try:
                result = confirm_upgrade(stripe, upgrades, upgrade, day)
            except AlreadyUpgraded:
                raise HTTPException(status_code=409, detail="This customer already upgraded.")
        return {**public(load_upgrade(upgrade_id, session)), "result": result}

    @app.post("/checkout")
    def checkout(body: CheckoutRequest, session: str | None = Depends(current_session)):
        try:
            plans_on_sale = load_plans(session).plans
        except HTTPException:
            if session is None:
                raise
            plans_on_sale = []
        if body.price_id not in {p.price_id for p in plans_on_sale}:
            raise HTTPException(status_code=400, detail="Not one of this app's plans.")
        visitor = {}
        if session:  # the clock and customer come first: Stripe only puts an object on a clock when it is made
            if not checkout_limit.hit(session):
                raise HTTPException(status_code=429, detail="Too many checkouts this hour. Try again later.")
            try:
                visitor = {"session": session, "customer": stripe.create_first_customer(session, int(now()))}
            except stripe_lib.PermissionError:
                raise HTTPException(
                    status_code=502,
                    detail="The API's Stripe key cannot start a checkout on a test clock. Give it Test clocks (write) and Customers (write) in the Stripe Dashboard.",
                )
        url = stripe.create_checkout_session(
            price_id=body.price_id,
            success_url=f"{web_url}/success?session_id={{CHECKOUT_SESSION_ID}}",
            cancel_url=f"{web_url}/pricing",
            **visitor,
        )
        return {"url": url}

    def played_year(session: str) -> Year | None:
        """The latest year of the visitor's current first customer, once it is finished."""
        first = first_customers.get(session)
        run_id = first and runs.last_run_id(session, first.customer_id)
        if not run_id or runs.get(run_id)["status"] != "done":
            return None
        clocks = [first.clock_id, *(clock for clock, _, _ in runs.lanes_of(run_id).values())]
        return Year(run_id, {first.customer_id} | runs.customers_of(run_id), clocks)

    def refresh_flow(session: str | None = None) -> None:
        """Copy one app's Stripe data into DuckDB, then rebuild the dbt models over everything."""
        with ingest_lock:
            if session:
                year = played_year(session)
                ingest(stripe, con.cursor(), session, year=year)
                build_models(db_path)
                save_copied_year(con.cursor(), session, year)
            else:
                ingest(stripe, con.cursor(), None, runs.last_run_id())
                build_models(db_path)

    def screen_session(session: str | None = Depends(current_session)) -> str | None:
        """Whose rows the money screens read. A visitor's are shown only while they are a copy of their
        latest finished year: nothing re-reads Stripe when they pay again, so an older copy can be there."""
        if session is None:
            return None
        year = played_year(session)
        return session if year and is_copied(con.cursor(), session, year) else NOTHING_TO_SHOW

    def refresh_at_start() -> None:
        # The free host wipes DuckDB on restart, so rebuild it from Stripe. A failure must not stop the API.
        try:
            refresh_flow()
        except Exception as e:
            print(f"Could not read Stripe at startup: {e}. Use POST /ingest to try again.")

    if refresh_on_start:
        run_executor(refresh_at_start)

    @app.post("/ingest")
    def run_ingest(session: str | None = Depends(current_session)):
        refresh_flow(session)
        return {"ok": True}

    def checked_month(month: str) -> str:
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", month):
            raise HTTPException(status_code=422, detail="Month must look like 2026-11.")
        return month

    @app.get("/flow/months")
    def flow_months(session: str | None = Depends(screen_session)):
        return {"months": flow.months(session)}

    @app.get("/flow")
    def flow_for_month(month: str, session: str | None = Depends(screen_session)):
        return flow.month(checked_month(month), session)

    @app.get("/flow/transactions")
    def flow_transactions(month: str, step: str, session: str | None = Depends(screen_session)):
        if step not in STEPS:
            raise HTTPException(status_code=422, detail=f"Step must be one of {', '.join(STEPS)}.")
        return flow.transactions(checked_month(month), step, session)

    @app.get("/metrics")
    def founder_metrics(session: str | None = Depends(screen_session)):
        """Month by month for the latest time machine run, oldest first. Empty until a year has been played."""
        return metrics.read(session)

    @app.get("/playground")
    def pricing_playground(session: str | None = Depends(screen_session)):
        """The latest year's customers with their real charges. Empty until a year has been played."""
        return playground.read(session)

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
        checkout = event["data"]["object"].to_dict()
        session_id = checkout["id"]
        record_payment(stripe.get_payment_details(session_id))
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
                record_payment(stripe.get_payment_details(session_id))
            except PaymentNotFound:
                raise HTTPException(status_code=404, detail="Payment not found")
            row = con.execute(
                "SELECT * FROM payments WHERE session_id = ?", [session_id]
            ).fetchone()
        cols = [d[0] for d in con.description]
        return dict(zip(cols, row))

    return app
