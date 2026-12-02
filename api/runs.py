"""Scenario runs: play a year on fresh Stripe test clocks and save what each month looked like."""

import calendar
import json
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field, model_validator

from api.gateway import RunLane

MONTHS = 12
MAX_LANES = 10
# Stripe calls made at once: enough to save time, well under the sandbox's rate limit.
TOGETHER = 5
# Events that decline the renewal charge: a yearly plan has no renewal inside the year.
DECLINE_EVENTS = ("fail", "recover")
HOUR = 3600
# Stripe keeps a renewal as a draft this long when a webhook endpoint or listener never acknowledges its
# `invoice.created` event, then finalizes and charges it anyway.
HELD_FOR = 72 * HOUR
# Every run starts on the same sandbox date, so results are deterministic: 2026-12-01 00:00 UTC.
START_YEAR, START_MONTH = 2026, 12


class Event(BaseModel):
    month: int = Field(ge=1, lt=12)  # month 0 is the signup month: nothing renews yet
    type: Literal["fail", "recover", "leave"]


class Lane(BaseModel):
    name: str = Field(min_length=1, max_length=30)
    interval: Literal["month", "year"]
    join_period: int = Field(default=0, ge=0, lt=12)  # 0 is the checkout day
    events: list[Event] = []

    @model_validator(mode="after")
    def one_event_per_month(self):
        months = [e.month for e in self.events]
        if len(months) != len(set(months)):
            raise ValueError("A month can hold only one event")
        if any(m <= self.join_period for m in months):
            raise ValueError("Events can only be placed after they join")
        left = min((e.month for e in self.events if e.type == "leave"), default=MONTHS)
        if any(m > left for m in months):
            raise ValueError("Nothing can happen to a customer after they leave")
        if self.interval == "year" and any(e.type in DECLINE_EVENTS for e in self.events):
            raise ValueError("A yearly plan has no renewal inside the year, so a card cannot fail")
        return self


class Scenario(BaseModel):
    # A visitor's first lane is their checkout customer. SafePlate's frozen year has three.
    lanes: list[Lane] = Field(min_length=1, max_length=MAX_LANES)


def month_start(n: int) -> int:
    """Unix time of the 1st of the n-th month of the run (0 = the signup month), 00:00 UTC."""
    index = START_MONTH - 1 + n
    return int(datetime(START_YEAR + index // 12, index % 12 + 1, 1, tzinfo=timezone.utc).timestamp())


def period_start(anchor: int, n: int) -> int:
    """When the n-th billing period begins: the anchor's day and time, n months on. A month without that
    day uses its last one, and it is always counted from the anchor, so the day comes back afterwards."""
    moment = datetime.fromtimestamp(anchor, tz=timezone.utc)
    year, month = divmod(moment.year * 12 + moment.month - 1 + n, 12)
    day = min(moment.day, calendar.monthrange(year, month + 1)[1])
    return int(moment.replace(year=year, month=month + 1, day=day).timestamp())


NOT_JOINED = {"status": "not_joined", "amount": 0, "fee": 0, "net": 0, "currency": "usd", "attempts": 0}


def month_result(invoices, subscription_status: str, start: int, end: int) -> dict:
    """What one lane looked like in one month, from `start` up to `end`, read from the invoices Stripe made."""
    invoice = next((i for i in invoices if start <= i.billed_at < end), None)
    if invoice is None:
        return {
            "status": "cancelled" if subscription_status == "canceled" else "covered",
            "amount": 0, "fee": 0, "net": 0, "currency": "usd", "attempts": 0,
        }
    status = invoice.status if invoice.status in ("paid", "failed") else "pending"
    return {
        "status": status, "amount": invoice.amount, "fee": invoice.fee, "net": invoice.net,
        "currency": invoice.currency, "attempts": invoice.attempt_count,
    }


class RunStore:
    """Saved runs in DuckDB, so a finished timeline can be replayed without asking Stripe."""

    def __init__(self, con):
        self._db = con

    @property
    def con(self):
        """A DuckDB connection is not safe to share between threads: the run thread and the
        request threads each get their own short-lived cursor."""
        return self._db.cursor()

    def create(
        self, run_id: str, scenario: dict, session: str | None = None, first_customer_id: str | None = None
    ) -> None:
        self.con.execute(
            "INSERT INTO runs (run_id, scenario_json, status, session, first_customer_id) VALUES (?, ?, 'running', ?, ?)",
            [run_id, json.dumps(scenario), session, first_customer_id],
        )

    def saved_months(self, run_id: str, lanes: int = 1) -> set[int]:
        """The periods saved for every lane. One saved for only some is played again."""
        rows = self.con.execute(
            "SELECT month FROM run_months WHERE run_id = ? GROUP BY month HAVING count(*) >= ?", [run_id, lanes]
        ).fetchall()
        return {r[0] for r in rows}

    def save_lane(self, run_id: str, lane: int, handle: RunLane) -> None:
        """An added customer's Stripe objects, written as each is made so a resume can find them."""
        self.con.execute(
            "INSERT OR REPLACE INTO run_lanes VALUES (?, ?, ?, ?, ?)",
            [run_id, lane, handle.clock_id, handle.customer_id, handle.subscription_id],
        )

    def lanes_of(self, run_id: str) -> dict[int, tuple[str, str, str]]:
        """lane -> (clock, customer, subscription) of the added customers. The subscription is "" until they join."""
        rows = self.con.execute(
            "SELECT lane, clock_id, customer_id, subscription_id FROM run_lanes WHERE run_id = ?", [run_id]
        ).fetchall()
        return {lane: (clock, customer, subscription) for lane, clock, customer, subscription in rows}

    def remember_customers(self, session: str, customer_ids: list[str], run_id: str | None = None) -> None:
        """Stripe has one ledger for the sandbox: these customers' charges belong to this visitor's app."""
        for customer_id in customer_ids:
            self.con.execute(
                "INSERT OR REPLACE INTO visitor_customers (customer_id, session, run_id) VALUES (?, ?, ?)",
                [customer_id, session, run_id],
            )

    def customers_of(self, run_id: str) -> set[str]:
        """The customers added for one year."""
        rows = self.con.execute("SELECT customer_id FROM visitor_customers WHERE run_id = ?", [run_id]).fetchall()
        return {r[0] for r in rows}

    def forget_customer(self, customer_id: str) -> None:
        self.con.execute("DELETE FROM visitor_customers WHERE customer_id = ?", [customer_id])

    def session_of(self, run_id: str) -> str | None:
        row = self.con.execute("SELECT session FROM runs WHERE run_id = ?", [run_id]).fetchone()
        return row[0] if row else None

    def first_customer_of(self, run_id: str) -> str | None:
        row = self.con.execute("SELECT first_customer_id FROM runs WHERE run_id = ?", [run_id]).fetchone()
        return row[0] if row else None

    def scenario_of(self, run_id: str) -> dict:
        row = self.con.execute("SELECT scenario_json FROM runs WHERE run_id = ?", [run_id]).fetchone()
        return json.loads(row[0])

    def reopen(self, run_id: str) -> None:
        self.con.execute("UPDATE runs SET status = 'running', error = NULL WHERE run_id = ?", [run_id])

    def save_month(self, run_id: str, lane: int, month: int, result: dict) -> None:
        self.con.execute(
            "INSERT OR REPLACE INTO run_months VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            [run_id, lane, month, result["status"], result["amount"], result["fee"],
             result["net"], result["currency"], result["attempts"]],
        )

    def finish(self, run_id: str, status: str, sandbox_time: int | None, error: str | None = None) -> None:
        self.con.execute(
            "UPDATE runs SET status = ?, sandbox_time = ?, error = ? WHERE run_id = ?",
            [status, sandbox_time, error, run_id],
        )

    def mark_interrupted_runs_stalled(self) -> None:
        """A run still "running" when the app starts lost its thread (restart or redeploy)."""
        self.con.execute("UPDATE runs SET status = 'stalled', error = 'The server restarted mid-run.' WHERE status = 'running'")

    def last_run_id(self, session: str | None = None, first_customer_id: str | None = None) -> str | None:
        row = self.con.execute(
            "SELECT run_id FROM runs WHERE session IS NOT DISTINCT FROM ? "
            "AND first_customer_id IS NOT DISTINCT FROM ? ORDER BY created_at DESC, rowid DESC LIMIT 1",
            [session, first_customer_id],
        ).fetchone()
        return row[0] if row else None

    def active_run_id(self, session: str | None = None) -> str | None:
        row = self.con.execute(
            "SELECT run_id FROM runs WHERE status = 'running' AND session IS NOT DISTINCT FROM ? LIMIT 1", [session]
        ).fetchone()
        return row[0] if row else None

    def get(self, run_id: str) -> dict | None:
        row = self.con.execute(
            "SELECT scenario_json, status, error, sandbox_time FROM runs WHERE run_id = ?", [run_id]
        ).fetchone()
        if row is None:
            return None
        scenario, status, error, sandbox_time = json.loads(row[0]), row[1], row[2], row[3]
        saved = self.con.execute(
            "SELECT lane, month, status, amount, fee, net, currency, attempts FROM run_months "
            "WHERE run_id = ? ORDER BY lane, month", [run_id],
        ).fetchall()
        lanes = []
        for index, spec in enumerate(scenario["lanes"]):
            months = [
                {"month": m, "status": s, "amount": a, "fee": f, "net": n, "currency": c, "attempts": at}
                for (ln, m, s, a, f, n, c, at) in saved if ln == index
            ]
            lanes.append({
                "name": spec["name"], "interval": spec["interval"], "join_period": spec.get("join_period", 0),
                "events": spec["events"], "months": months,
            })
        return {
            "run_id": run_id, "status": status, "error": error, "sandbox_time": sandbox_time,
            "lanes": lanes, **summarize(lanes),
        }


def summarize(lanes: list[dict]) -> dict:
    """Totals and a per-customer breakdown, from months that were really charged."""
    by_customer = []
    for lane in lanes:
        paid = [m for m in lane["months"] if m["status"] == "paid"]
        charged, fees = sum(m["amount"] for m in paid), sum(m["fee"] for m in paid)
        by_customer.append(
            {"name": lane["name"], "plan": lane["interval"], "charged": charged, "fees": fees, "keep": charged - fees}
        )
    charged, fees = sum(c["charged"] for c in by_customer), sum(c["fees"] for c in by_customer)
    totals = {"charged": charged, "fees": fees, "refunds": 0, "keep": charged - fees, "currency": "usd"}
    return {"totals": totals, "by_customer": by_customer}


def new_run_id() -> str:
    return uuid.uuid4().hex[:8]


def together(call, items) -> list:
    """`call` on every item, a few at a time, with the answers in the items' order."""
    items = list(items)
    if len(items) < 2:
        return [call(item) for item in items]
    with ThreadPoolExecutor(TOGETHER) as pool:
        return list(pool.map(call, items))


def wait_until_ready(gateway, handles, sleep) -> None:
    pending = list(handles)
    while pending:
        ready = together(lambda h: gateway.run_clock_ready(h.clock_id), pending)
        pending = [h for h, done in zip(pending, ready) if not done]
        if pending:
            sleep(1.5)


def play_year(
    gateway, store: RunStore, run_id: str, scenario: dict, sleep=time.sleep, session: str | None = None
) -> None:
    """Create the clocks, then advance them one month at a time, saving each month as Stripe settles it."""
    try:
        specs = [{"name": l["name"], "interval": l["interval"]} for l in scenario["lanes"]]
        handles = gateway.create_run_clocks(run_id, specs, session=session)
        if session:
            store.remember_customers(session, [h.customer_id for h in handles])

        def record(month: int) -> None:
            for index, handle in enumerate(handles):
                reading = gateway.read_run_lane(handle.customer_id)
                result = month_result(reading.invoices, reading.subscription_status, month_start(month), month_start(month + 1))
                store.save_month(run_id, index, month, result)

        record(0)
        target = month_start(0)
        for month in range(1, MONTHS):
            # Stripe charges a renewal about an hour after creating it: stop one hour past midnight.
            target = month_start(month) + HOUR
            recovering = []
            for spec, handle in zip(scenario["lanes"], handles):
                if any(e["month"] == month and e["type"] in DECLINE_EVENTS for e in spec["events"]):
                    gateway.apply_card_fail(handle.customer_id)
                if any(e["month"] == month and e["type"] == "recover" for e in spec["events"]):
                    recovering.append(handle)
            for handle in handles:
                gateway.advance_run_clock(handle.clock_id, target)
            wait_until_ready(gateway, handles, sleep)
            # The first attempt has failed. Give the customer a good card, then move past Stripe's own retry time.
            for handle in recovering:
                retry_at = gateway.next_retry_at(handle.customer_id)
                gateway.apply_good_card(handle.customer_id)
                gateway.advance_run_clock(handle.clock_id, retry_at + HOUR)
            wait_until_ready(gateway, recovering, sleep)
            record(month)
            # Leaving lands after that month's renewal is charged, so only later months are cancelled.
            for spec, handle in zip(scenario["lanes"], handles):
                if any(e["month"] == month and e["type"] == "leave" for e in spec["events"]):
                    gateway.cancel_subscription(handle.subscription_id)
        store.finish(run_id, "done", target)
    except Exception as exc:  # noqa: BLE001 - any failure must end the run, never leave it "running"
        store.finish(run_id, "failed", None, str(exc))


def play_first_year(gateway, store: RunStore, run_id: str, scenario: dict, first, sleep=time.sleep) -> None:
    """Carry the first customer's own subscription forward, one billing period at a time, on their own clock,
    so they are never charged for the checkout period again. Every added customer gets their own clock at the
    same starting time, and their subscription only when the year reaches the period they join.

    A clock only moves forward, so a year that stopped part way is picked up, never restarted: saved periods
    stay as they are, and each step is taken only if Stripe shows it still has to be."""
    try:
        specs = scenario["lanes"]
        events = [{e["month"]: e["type"] for e in spec["events"]} for spec in specs]
        joins = [spec.get("join_period", 0) for spec in specs]
        handles = [RunLane(specs[0]["name"], specs[0]["interval"], first.clock_id, first.customer_id, first.subscription_id)]

        made = store.lanes_of(run_id)
        for lane, spec in enumerate(specs[1:], start=1):
            if lane not in made:
                clock_id, customer_id = gateway.create_lane_customer(run_id, spec["name"], first.session, first.anchor)
                made[lane] = (clock_id, customer_id, "")
            handles.append(RunLane(spec["name"], spec["interval"], *made[lane]))
            store.save_lane(run_id, lane, handles[lane])
            store.remember_customers(first.session, [handles[lane].customer_id], run_id)

        def advance(targets: dict[int, int]) -> None:
            """Move every lane's clock that is not there yet, then wait for all of them together."""
            def move(lane: int) -> bool:
                clock = handles[lane].clock_id
                if gateway.run_clock_time(clock) >= targets[lane]:
                    return False
                gateway.advance_run_clock(clock, targets[lane])
                return True

            moved = together(move, targets)
            wait_until_ready(gateway, [handles[lane] for lane, did in zip(targets, moved) if did], sleep)

        def result(lane: int, period: int) -> dict:
            if period < joins[lane]:
                return dict(NOT_JOINED)
            reading = gateway.read_run_lane(handles[lane].customer_id)
            start, end = period_start(first.anchor, period), period_start(first.anchor, period + 1)
            return month_result(reading.invoices, reading.subscription_status, start, end)

        def cancelled(lane: int) -> bool:
            return gateway.read_run_lane(handles[lane].customer_id).subscription_status == "canceled"

        def subscription_of_first(lane: int) -> str | None:
            """Checkout saved the first customer's card on their Subscription; the others' is on the Customer."""
            return first.subscription_id if lane == 0 else None

        def join(period: int) -> None:
            joiners = [lane for lane in range(1, len(specs)) if joins[lane] == period]
            starts_at = period_start(first.anchor, period)
            advance({lane: starts_at for lane in joiners})
            for lane in joiners:
                handle = handles[lane]
                if handle.subscription_id:
                    continue
                # Stripe may have made it just before the year stopped: never subscribe anyone twice.
                made_id = gateway.read_run_lane(handle.customer_id).subscription_id or gateway.subscribe_lane(
                    handle.customer_id, handle.interval, first.session, first.anchor, starts_at
                )
                handles[lane] = replace(handle, subscription_id=made_id)
                store.save_lane(run_id, lane, handles[lane])

        def read(period: int, lanes) -> dict[int, dict]:
            return dict(zip(lanes, together(lambda lane: result(lane, period), lanes)))

        def reach(period: int) -> dict[int, dict]:
            """Take every clock through this period's billing, and say what each customer was charged."""
            join(period)
            billed_at = period_start(first.anchor, period)
            # Stripe charges a renewal about an hour after creating it: stop one hour past the billing time.
            target = billed_at + HOUR
            for lane, handle in enumerate(handles):
                declines = events[lane].get(period) in DECLINE_EVENTS
                if declines and gateway.run_clock_time(handle.clock_id) < target and not cancelled(lane):
                    gateway.apply_card_fail(handle.customer_id, subscription_id=subscription_of_first(lane))
            advance({lane: target for lane in range(len(handles))})
            results = read(period, range(len(handles)))

            # A renewal still waiting was held back. Move just those clocks past the hold, so Stripe charges it.
            held = [lane for lane in results if results[lane]["status"] == "pending"]
            advance({lane: billed_at + HELD_FOR + HOUR for lane in held})
            results.update(read(period, held))

            retries = {}
            for lane, handle in enumerate(handles):
                if events[lane].get(period) == "recover" and results[lane]["status"] == "failed":
                    # The first attempt has failed. Give the customer a good card, then move past Stripe's retry time.
                    retry_at = gateway.next_retry_at(handle.customer_id)
                    gateway.apply_good_card(handle.customer_id, subscription_id=subscription_of_first(lane))
                    retries[lane] = retry_at + HOUR
            advance(retries)
            results.update(read(period, list(retries)))

            # Never save an uncharged period as if it were settled, or cancel someone while their invoice waits:
            # Stripe never charges a draft after its subscription is cancelled.
            for lane, found in results.items():
                if found["status"] == "pending":
                    raise RuntimeError(f"Stripe has not charged {specs[lane]['name']}'s renewal yet.")
            return results

        wait_until_ready(gateway, handles, sleep)  # a clock may still be moving from before a restart
        saved = store.saved_months(run_id, len(specs))
        for period in range(MONTHS):
            if period not in saved:
                if period:
                    results = reach(period)
                else:  # nothing has to move: whoever joins on the checkout day is charged as they subscribe
                    join(period)
                    results = read(period, range(len(specs)))
                for lane, found in results.items():
                    store.save_month(run_id, lane, period, found)
            # Leaving lands after that period's renewal is charged, so only later periods are cancelled.
            for lane, handle in enumerate(handles):
                if events[lane].get(period) == "leave" and not cancelled(lane):
                    gateway.cancel_subscription(handle.subscription_id)
        store.finish(run_id, "done", period_start(first.anchor, MONTHS - 1) + HOUR)
    except Exception as exc:  # noqa: BLE001 - any failure must end the run, never leave it "running"
        store.finish(run_id, "failed", None, str(exc))
