import calendar
import hashlib
import hmac
import json
import time
from dataclasses import dataclass, replace
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient

from api.gateway import (
    BalanceTxn,
    FirstClock,
    PayoutRecord,
    LaneReading,
    MetricInvoice,
    MetricInvoiceLine,
    MetricSubscription,
    PaymentDetails,
    PaymentNotFound,
    Plan,
    PlanCatalog,
    ProductNotSeeded,
    RunInvoice,
    RunLane,
    RunMetrics,
    UpgradeInvoice,
    UpgradeLine,
    UpgradePreview,
    UpgradeSetup,
    VisitorApp,
)
from api.main import create_app

WEBHOOK_SECRET = "whsec_test_secret"

DEC_1_2026 = 1796083200
PRICE = {"month": 900, "year": 9000}


def month_starts_between(start: int, end: int) -> list[int]:
    """Every 1st of a month at 00:00 UTC in (start, end]."""
    moment = datetime.fromtimestamp(start, tz=timezone.utc)
    year, month = moment.year, moment.month
    found = []
    while True:
        month += 1
        if month > 12:
            year, month = year + 1, 1
        boundary = int(datetime(year, month, 1, tzinfo=timezone.utc).timestamp())
        if boundary > end:
            return found
        found.append(boundary)


def stripe_fee(amount: int) -> int:
    return round(amount * 0.029) + 30


def renewals_between(anchor: int, start: int, end: int) -> list[int]:
    """The sandbox's renewal times in (start, end] for a subscription begun at `anchor`: the same day and
    time each month, or the month's last day when it has no such day."""
    first = datetime.fromtimestamp(anchor, tz=timezone.utc)
    found = []
    for n in range(1, 40):
        year, month = first.year + (first.month - 1 + n) // 12, (first.month - 1 + n) % 12 + 1
        at = int(first.replace(year=year, month=month, day=min(first.day, calendar.monthrange(year, month)[1])).timestamp())
        if at > end:
            break
        if at > start:
            found.append(at)
    return found


RETRY_AFTER = 157_000  # seconds from the failed attempt to Stripe's next one: about 43.6 hours, as probed
HELD_FOR = 72 * 3600  # how long a renewal waits as a draft when a webhook never acknowledged invoice.created


class FakeRunCustomer:
    """One test clock customer, behaving like the sandbox: renews monthly. A declined renewal leaves
    the invoice open after attempt 1 with a next attempt scheduled. A good card by then pays it
    (attempt 2); a card that still declines makes Stripe cancel the subscription."""

    def __init__(
        self, name: str, interval: str, key: str | None = None, anchor: int = DEC_1_2026, subscribed: bool = True
    ):
        self.name, self.interval = name, interval
        self.key = key or name  # unique across visitors: ids must not collide in the one shared sandbox
        self.anchor = self.time = anchor
        self.card_declines = False
        self.held_for: int | None = None  # set to make renewals wait as drafts, as the sandbox once did
        self.status = "none"
        self.canceled_at: int | None = None
        self.invoices: list[RunInvoice] = []
        if subscribed:
            self.subscribe(interval, anchor)

    def subscribe(self, interval: str, anchor: int) -> None:
        """Starts now and renews on the anchor's day, as the sandbox does with a billing cycle anchor."""
        self.interval, self.anchor, self.started, self.status = interval, anchor, self.time, "active"
        self._bill(self.time)

    def _paid(self, index: int, at: int, amount: int, attempts: int) -> RunInvoice:
        fee = stripe_fee(amount)
        return RunInvoice(f"in_{self.key}_{index}", amount, "usd", "paid", at, attempts, None, fee, amount - fee)

    def _bill(self, at: int) -> None:
        amount, n = PRICE[self.interval], len(self.invoices)
        if self.card_declines:
            retry = at + RETRY_AFTER
            self.invoices.append(RunInvoice(f"in_{self.key}_{n}", amount, "usd", "failed", at, 1, retry, 0, 0))
        else:
            self.invoices.append(self._paid(n, at, amount, 1))

    def _retry_due(self, before: int) -> None:
        last = self.invoices[-1] if self.invoices else None
        if last is None or last.status != "failed" or last.next_attempt_at is None or last.next_attempt_at > before:
            return
        if self.card_declines:
            self.status, self.canceled_at = "canceled", last.next_attempt_at
            self.invoices[-1] = RunInvoice(last.invoice_id, last.amount, "usd", "failed", last.billed_at, 4, None, 0, 0)
        else:
            self.invoices[-1] = self._paid(len(self.invoices) - 1, last.billed_at, last.amount, 2)

    def _renew(self, at: int) -> None:
        if self.held_for is None:
            self._bill(at)
        else:
            n = len(self.invoices)
            self.invoices.append(RunInvoice(f"in_{self.key}_{n}", PRICE[self.interval], "usd", "draft", at, 0, None, 0, 0))

    def _release(self, by: int) -> None:
        """Finalize and charge a held draft whose wait is over. One cancelled meanwhile is never charged."""
        last = self.invoices[-1] if self.invoices else None
        if last is None or last.status != "draft" or self.status != "active" or last.billed_at + self.held_for > by:
            return
        self.invoices.pop()
        self._bill(last.billed_at)
        if self.card_declines:
            charged_at = last.billed_at + self.held_for
            self.invoices[-1] = replace(self.invoices[-1], next_attempt_at=charged_at + RETRY_AFTER)

    def advance(self, to: int) -> None:
        assert to > self.time, "Stripe never moves a test clock backwards"
        for boundary in renewals_between(self.anchor, self.time, to):
            self._release(boundary)
            self._retry_due(boundary)
            if self.status == "active" and self.interval == "month":
                self._renew(boundary)
        self._release(to)
        self._retry_due(to)
        self.time = to


@dataclass
class FakeFirstClock:
    """A first customer's test clock. `created` is real time; `frozen_time` is the clock's own."""

    clock_id: str
    session: str
    customer_id: str
    created: int
    frozen_time: int


class FakeStripe:
    """Stands in for Stripe's API only. Everything else in the app is real."""

    def __init__(self):
        self.payments: dict[str, PaymentDetails] = {}
        self.checkouts: list[dict] = []
        self.first_clocks: dict[str, FakeFirstClock] = {}  # only the ones that still exist, by clock id
        self.first_clocks_made = 0
        self.run_customers: dict[str, FakeRunCustomer] = {}
        self.advances: list[tuple[str, int]] = []  # every move of a first customer's clock
        self.deleted_runs: list[str] = []
        self.balance_txns: list[BalanceTxn] = []
        self.app_catalogs: dict[str, PlanCatalog] = {}
        self.run_sessions: list[str | None] = []
        self.lane_sessions: list[str] = []  # whose app each added customer was made for
        self.clock_time = 1_800_000_000  # "now" for the app and the fake alike, so tests can move time
        self.app_created: dict[str, int] = {}
        self.app_originals: dict[str, dict] = {}
        self.deleted_sessions: list[str] = []
        self.upgrade_sessions: list[str] = []
        self.deleted_upgrade_sessions: list[str] = []
        self.payouts: list[PayoutRecord] = []
        # Yearly listed first on purpose: the API, not Stripe's ordering, decides display order.
        self.catalog = PlanCatalog(
            product_name="SafePlate Pro",
            product_description="Allergen classifier for restaurant menus.",
            plans=[
                Plan(price_id="price_year_9000", interval="year", amount=9000, currency="usd"),
                Plan(price_id="price_month_900", interval="month", amount=900, currency="usd"),
            ],
        )

    def list_plans(self, session: str | None = None) -> PlanCatalog:
        if session is not None:
            if session not in self.app_catalogs:
                raise ProductNotSeeded()
            return self.app_catalogs[session]
        if self.catalog is None:
            raise ProductNotSeeded()
        return self.catalog

    def create_app(self, session: str, name: str, month: int, yearly: bool) -> PlanCatalog:
        amounts = [("month", month)] + ([("year", month * 10)] if yearly else [])
        self.app_catalogs[session] = PlanCatalog(
            name, None, [Plan(f"price_{session}_{i}_{a}", i, a, "usd") for i, a in amounts]
        )
        self.app_created[session] = self.clock_time
        self.app_originals[session] = {"month": month, "year": month * 10}
        return self.app_catalogs[session]

    def list_visitor_apps(self) -> list[VisitorApp]:
        return [VisitorApp(s, self.app_created[s]) for s in self.app_catalogs]

    def delete_visitor_data(self, session: str) -> None:
        """Archive the app's product and prices and delete its test clocks, as the real gateway does."""
        for clock in self.first_clocks_of(session):
            del self.first_clocks[clock.clock_id]
        self.app_catalogs.pop(session, None)
        self.deleted_sessions.append(session)

    def original_prices(self, session: str) -> dict:
        return self.app_originals[session]

    def set_prices(self, month: int, year: int, session: str | None = None) -> PlanCatalog:
        if session is not None:
            current = self.app_catalogs[session]
            self.app_catalogs[session] = PlanCatalog(
                current.product_name, current.product_description,
                [Plan(f"price_{session}_{i}_{a}", i, a, "usd") for i, a in (("month", month), ("year", year))],
            )
            return self.app_catalogs[session]
        if self.catalog is None:
            raise ProductNotSeeded()
        self.catalog = PlanCatalog(
            self.catalog.product_name, self.catalog.product_description,
            [Plan(f"price_{i}_{a}", i, a, "usd") for i, a in (("month", month), ("year", year))],
        )
        return self.catalog

    # Scenario runs: one test clock per customer lane.
    def create_run_clocks(self, run_id: str, lanes: list[dict], session: str | None = None) -> list[RunLane]:
        self.run_sessions.append(session)
        self.customer_runs = getattr(self, "customer_runs", {})
        if session is None:  # "the latest run" is SafePlate's: visitors' runs are always asked for by id
            self.latest_run = run_id
        handles = []
        for lane in lanes:
            key = f"{session}_{lane['name']}" if session else lane["name"]
            self.run_customers[f"cus_{key}"] = FakeRunCustomer(lane["name"], lane["interval"], key)
            self.customer_runs[f"cus_{key}"] = run_id
            handles.append(RunLane(lane["name"], lane["interval"], f"clock_{key}", f"cus_{key}", f"sub_{key}"))
        return handles

    def apply_card_fail(self, customer_id: str, subscription_id: str | None = None) -> None:
        self._set_card(customer_id, subscription_id, declines=True)

    def apply_good_card(self, customer_id: str, subscription_id: str | None = None) -> None:
        self._set_card(customer_id, subscription_id, declines=False)

    def _set_card(self, customer_id: str, subscription_id: str | None, declines: bool) -> None:
        # Checkout saved the first customer's card on their Subscription, which wins over the Customer's.
        if customer_id.startswith("cus_first_") and subscription_id is None:
            return
        self.run_customers[customer_id].card_declines = declines

    def next_retry_at(self, customer_id: str) -> int:
        return self.run_customers[customer_id].invoices[-1].next_attempt_at

    def cancel_subscription(self, subscription_id: str) -> None:
        customer = self.run_customers[subscription_id.replace("sub_", "cus_")]
        customer.status, customer.canceled_at = "canceled", customer.time

    def read_run_metrics(self, run_id: str | None = None) -> RunMetrics:
        """One run's subscriptions and invoices (the latest when none is named), shaped like the real gateway's."""
        run_id = run_id or getattr(self, "latest_run", None)
        return self._metrics_of(
            [i for i, r in getattr(self, "customer_runs", {}).items() if r == run_id]
        )

    def read_clock_metrics(self, clock_ids: list[str]) -> RunMetrics:
        customers = [
            self.first_clocks[i].customer_id if i in self.first_clocks else i.replace("clock_", "cus_") for i in clock_ids
        ]
        return self._metrics_of([c for c in customers if self.run_customers[c].status != "none"])

    def _metrics_of(self, customer_ids: list[str]) -> RunMetrics:
        subscriptions, invoices, lines = [], [], []
        for customer_id in customer_ids:
            c = self.run_customers[customer_id]
            subscriptions.append(MetricSubscription(
                f"sub_{c.key}", customer_id, c.name, c.status, c.interval, PRICE[c.interval], "usd",
                c.started, c.canceled_at, c.time,
            ))
            for inv in c.invoices:
                paid = inv.status == "paid"
                status = "paid" if paid else "open"  # a failed payment is an open invoice that was tried
                invoices.append(MetricInvoice(
                    inv.invoice_id, customer_id, status, inv.amount, inv.amount if paid else 0, "usd",
                    inv.billed_at, inv.attempt_count, inv.fee, inv.net,
                ))
                lines.append(MetricInvoiceLine(f"il_{inv.invoice_id}", inv.invoice_id, inv.amount, "usd"))
        return RunMetrics(subscriptions, invoices, lines)

    def advance_run_clock(self, clock_id: str, frozen_time: int) -> None:
        customer = getattr(self, "run_customers", {}).get(clock_id.replace("clock_", "cus_"))
        if customer is None:  # the upgrade demo's clock
            self.upgrade_clock_time = frozen_time
            return
        customer.advance(frozen_time)
        if clock_id in self.first_clocks:
            self.first_clocks[clock_id].frozen_time = frozen_time
            self.advances.append((clock_id, frozen_time))

    def run_clock_time(self, clock_id: str) -> int:
        if clock_id in self.first_clocks:
            return self.first_clocks[clock_id].frozen_time
        return self.run_customers[clock_id.replace("clock_", "cus_")].time

    def create_lane_customer(self, run_id: str, name: str, session: str, anchor: int) -> tuple[str, str]:
        self.lane_sessions.append(session)
        key = f"{run_id}_{len(self.lane_sessions)}"
        self.run_customers[f"cus_{key}"] = FakeRunCustomer(name, "month", key, anchor=anchor, subscribed=False)
        return f"clock_{key}", f"cus_{key}"

    def subscribe_lane(self, customer_id: str, interval: str, session: str, anchor: int, starts_at: int) -> str:
        customer = self.run_customers[customer_id]
        assert customer.status == "none", "nobody is subscribed twice"
        assert customer.time == starts_at, "the clock must stand exactly at the joining day"
        customer.subscribe(interval, anchor)
        return f"sub_{customer.key}"

    def run_clock_ready(self, clock_id: str) -> bool:
        return True

    def read_run_lane(self, customer_id: str) -> LaneReading:
        c = self.run_customers[customer_id]
        subscription_id = None if c.status == "none" else f"sub_{c.key}"
        return LaneReading(invoices=list(c.invoices), subscription_status=c.status, subscription_id=subscription_id)

    def delete_run_clocks(self, run_id: str) -> None:
        self.deleted_runs.append(run_id)

    # Upgrade demo. The math is Stripe's, to the second, and matches what the sandbox returned:
    # upgrading at noon on Dec 14 credits 508 and charges 8667 (total 8159).
    def delete_upgrade_clocks(self, session: str | None = None) -> None:
        self.upgrade_clocks_deleted = getattr(self, "upgrade_clocks_deleted", 0) + 1
        if session:
            self.deleted_upgrade_sessions.append(session)

    def create_upgrade_customer(self, upgrade_id: str, session: str | None = None, name: str = "Priya") -> UpgradeSetup:
        if session:
            self.upgrade_sessions.append(session)
        self.upgrade_applied: list[int] = []
        self.upgrade_clock_time = DEC_1_2026
        return UpgradeSetup(name, f"clock_{upgrade_id}", f"cus_{upgrade_id}", f"sub_{upgrade_id}", f"si_{upgrade_id}")

    def _upgrade_lines(self, at: int) -> list[UpgradeLine]:
        jan_1, next_dec_1 = month_starts_between(DEC_1_2026, DEC_1_2026 + 400 * 86400)[0], DEC_1_2026 + 365 * 86400
        credit = round(PRICE["month"] * (jan_1 - at) / (jan_1 - DEC_1_2026))
        remaining = round(PRICE["year"] * (next_dec_1 - at) / (next_dec_1 - DEC_1_2026))
        return [
            UpgradeLine("Unused time on SafePlate Pro", -credit, at, jan_1, True),
            UpgradeLine("Remaining time on SafePlate Pro", remaining, at, next_dec_1, True),
        ]

    def preview_upgrade(self, setup: UpgradeSetup, proration_date: int) -> UpgradePreview:
        lines = self._upgrade_lines(proration_date)
        return UpgradePreview(lines=lines, total=sum(l.amount for l in lines), currency="usd")

    def apply_upgrade(self, setup: UpgradeSetup, proration_date: int) -> UpgradeInvoice:
        assert self.upgrade_clock_time == proration_date, "the clock must be at the upgrade date first"
        self.upgrade_applied.append(proration_date)
        lines = self._upgrade_lines(proration_date)
        total = sum(l.amount for l in lines)
        fee = stripe_fee(total)
        return UpgradeInvoice("in_upgrade", lines, total, "usd", "paid", fee, total - fee)

    def list_balance_transactions(
        self, only_customers: set[str] | None = None, exclude_customers: set[str] | None = None
    ) -> list[BalanceTxn]:
        """The one shared ledger. `txn_customers` says whose charge a transaction is, when it is a customer's."""
        owner = getattr(self, "txn_customers", {})
        if only_customers is not None:
            return [t for t in self.balance_txns if owner.get(t.txn_id) in only_customers]
        if exclude_customers:
            return [t for t in self.balance_txns if owner.get(t.txn_id) not in exclude_customers]
        return list(self.balance_txns)

    def list_payouts(self) -> list[PayoutRecord]:
        return list(self.payouts)

    def create_first_customer(self, session: str, now: int) -> str:
        self.first_clocks_made += 1
        n = self.first_clocks_made
        self.first_clocks[f"clock_first_{n}"] = FakeFirstClock(f"clock_first_{n}", session, f"cus_first_{n}", now, now)
        return f"cus_first_{n}"

    def first_clocks_of(self, session: str) -> list[FakeFirstClock]:
        return [c for c in self.first_clocks.values() if c.session == session]

    def pay(self, session_id: str, checkout: int = -1) -> None:
        """The visitor pays one of the opened checkouts (the latest unless said otherwise). Stripe makes the
        subscription and its first invoice on the customer's clock."""
        opened = self.checkouts[checkout]
        number = opened["customer"].rsplit("_", 1)[1]
        interval = "year" if "_year_" in opened["price_id"] else "month"
        clock = next((c for c in self.first_clocks.values() if c.customer_id == opened["customer"]), None)
        if clock:
            self.run_customers[opened["customer"]] = FakeRunCustomer(
                "Priya", interval, opened["customer"], anchor=clock.frozen_time
            )
        self.payments[session_id] = PaymentDetails(
            session_id=session_id, payment_intent_id=f"pi_{number}", customer_name="Priya",
            customer_email="priya@example.com", card_brand="visa", card_last4="4242", currency="usd",
            interval=interval, gross=PRICE[interval], fee=stripe_fee(PRICE[interval]),
            net=PRICE[interval] - stripe_fee(PRICE[interval]), paid_at=self.clock_time, available_on=self.clock_time,
            session=opened["session"], customer_id=opened["customer"], subscription_id=f"sub_first_{number}",
        )

    def read_first_customer(self, customer_id: str) -> FirstClock | None:
        found = next((c for c in self.first_clocks.values() if c.customer_id == customer_id), None)
        return FirstClock(found.clock_id, found.created, found.created) if found else None

    def delete_older_first_clocks(self, session: str, keep_clock_id: str) -> None:
        kept = self.first_clocks[keep_clock_id]
        for clock in self.first_clocks_of(session):
            if clock.clock_id != keep_clock_id and clock.created <= kept.created:
                del self.first_clocks[clock.clock_id]

    def create_checkout_session(
        self, price_id: str, success_url: str, cancel_url: str, session: str | None = None, customer: str | None = None
    ) -> str:
        self.checkouts.append(
            {"price_id": price_id, "success_url": success_url, "cancel_url": cancel_url, "session": session,
             "customer": customer}
        )
        return "https://checkout.stripe.test/c/pay/cs_test_abc"

    def get_payment_details(self, session_id: str) -> PaymentDetails:
        try:
            return self.payments[session_id]
        except KeyError:
            raise PaymentNotFound(session_id)


def sign(payload: bytes, secret: str = WEBHOOK_SECRET, timestamp: int | None = None) -> str:
    """Stripe's documented scheme: HMAC-SHA256 of '<timestamp>.<raw body>'."""
    t = timestamp or int(time.time())
    digest = hmac.new(secret.encode(), f"{t}.".encode() + payload, hashlib.sha256).hexdigest()
    return f"t={t},v1={digest}"


def completed_event(
    event_id: str, session_id: str, event_type: str = "checkout.session.completed"
) -> bytes:
    return json.dumps(
        {
            "id": event_id,
            "object": "event",
            "type": event_type,
            "data": {"object": {"id": session_id, "object": "checkout.session"}},
        }
    ).encode()


@pytest.fixture
def stripe_fake():
    return FakeStripe()


@pytest.fixture
def db_path(tmp_path):
    return str(tmp_path / "test.duckdb")


@pytest.fixture
def client(db_path, stripe_fake):
    app = create_app(
        stripe=stripe_fake,
        db_path=db_path,
        webhook_secret=WEBHOOK_SECRET,
        web_url="http://localhost:3000",
        run_executor=lambda job: job(),  # play the year inline so tests are deterministic
    )
    yield TestClient(app)
    app.state.con.close()


def deliver(client, body: bytes, signature: str | None = None):
    return client.post(
        "/webhooks/stripe",
        content=body,
        headers={"stripe-signature": signature or sign(body), "content-type": "application/json"},
    )
