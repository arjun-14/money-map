import re
from dataclasses import dataclass, replace
from datetime import datetime, timezone

import stripe
from stripe import InvalidRequestError

RATE_LIMIT_RETRIES = 6  # with the SDK's backoff, about twenty seconds of waiting before giving up


class PatientHTTPClient(stripe.RequestsClient):
    """The SDK retries a 429 only when Stripe's header asks it to. A year of ten customers makes enough calls
    to be rate limited, and one refusal must not end it. A retried write keeps its idempotency key."""

    def _should_retry(self, response, api_connection_error, num_retries, max_network_retries):
        if response is not None and response[1] == 429 and num_retries < (max_network_retries or 0):
            return True
        return super()._should_retry(response, api_connection_error, num_retries, max_network_retries)


def _email(name: str) -> str:
    """A typed name may hold spaces or letters an address cannot."""
    return f"{'.'.join(re.findall('[a-z0-9]+', name.lower())) or 'customer'}@example.com"


class PaymentNotFound(Exception):
    """No paid Checkout Session with that id exists in Stripe."""


class ProductNotSeeded(Exception):
    """No active product tagged metadata.app=safeplate. Run `make seed`."""


@dataclass(frozen=True)
class PaymentDetails:
    """One paid Checkout Session, flattened from Stripe's objects.

    Money is integer minor units (cents) plus a currency code.
    gross/fee/net come straight from the balance transaction.
    """

    session_id: str
    payment_intent_id: str
    customer_name: str | None
    customer_email: str | None
    card_brand: str | None
    card_last4: str | None
    currency: str
    interval: str | None  # "month" or "year"
    gross: int
    fee: int
    net: int
    paid_at: int  # unix seconds
    available_on: int  # unix seconds
    session: str | None = None  # the visitor whose app was bought; SafePlate has none
    customer_id: str | None = None
    subscription_id: str | None = None


@dataclass(frozen=True)
class FirstClock:
    """The test clock a first customer was made on, as Stripe tells it."""

    clock_id: str
    created: int  # real time
    anchor: int  # the clock's time when the customer was made; stays put when the clock moves on


@dataclass(frozen=True)
class Plan:
    """One recurring Stripe Price of the SafePlate product."""

    price_id: str
    interval: str  # "month" or "year"
    amount: int  # minor units (cents)
    currency: str


@dataclass(frozen=True)
class PlanCatalog:
    product_name: str
    product_description: str | None
    plans: list[Plan]


@dataclass(frozen=True)
class ClockInvoice:
    """One invoice of a test clock customer. Money is integer cents."""

    invoice_id: str
    amount: int
    currency: str
    status: str
    billed_at: int  # unix seconds, on the sandbox clock
    attempt_count: int
    next_attempt_at: int | None


@dataclass(frozen=True)
class RunLane:
    """The Stripe objects behind one customer lane of a scenario run."""

    name: str
    interval: str  # "month" or "year"
    clock_id: str
    customer_id: str
    subscription_id: str


@dataclass(frozen=True)
class RunInvoice:
    """One invoice of a run customer. Money is integer cents; fee and net come from the balance transaction."""

    invoice_id: str
    amount: int
    currency: str
    status: str  # paid, failed (open and already tried), open, void, uncollectible
    billed_at: int  # unix seconds, on the sandbox clock
    attempt_count: int
    next_attempt_at: int | None
    fee: int  # 0 until a charge succeeded
    net: int


@dataclass(frozen=True)
class BalanceTxn:
    """One row of Stripe's balance: a charge, refund, dispute or payout. Money is integer minor units.

    `amount` moves the balance by its gross value, `fee` is what Stripe kept, `net` is amount minus fee.
    """

    txn_id: str
    type: str  # charge, refund, adjustment, payout, ...
    category: str  # Stripe's reporting_category: charge, refund, dispute, payout, ...
    amount: int
    fee: int
    net: int
    currency: str
    created: int  # unix seconds
    available_on: int
    description: str | None
    source_id: str | None  # the charge, refund, dispute or payout behind this row


@dataclass(frozen=True)
class PayoutRecord:
    payout_id: str
    amount: int
    currency: str
    created: int
    arrival_date: int
    status: str


@dataclass(frozen=True)
class LaneReading:
    invoices: list[RunInvoice]
    subscription_status: str  # "active", "canceled", ...
    subscription_id: str | None = None  # none until the customer has joined


@dataclass(frozen=True)
class MetricSubscription:
    """One subscription of the latest run. Money is integer cents; times are on the sandbox clock."""

    subscription_id: str
    customer_id: str
    customer_name: str
    status: str  # Stripe's own: active, past_due, canceled, ...
    interval: str  # "month" or "year"
    amount: int  # what one billing period costs
    currency: str
    started_at: int
    canceled_at: int | None
    clock_time: int  # where the customer's test clock stands now


@dataclass(frozen=True)
class MetricInvoice:
    """One invoice, with the fee Stripe kept once it was paid (0 until then)."""

    invoice_id: str
    customer_id: str
    status: str  # Stripe's own: draft, open, paid, void, uncollectible
    total: int
    amount_paid: int
    currency: str
    created: int  # sandbox clock
    attempt_count: int
    fee: int
    net: int


@dataclass(frozen=True)
class MetricInvoiceLine:
    line_id: str
    invoice_id: str
    amount: int
    currency: str


@dataclass(frozen=True)
class RunMetrics:
    subscriptions: list[MetricSubscription]
    invoices: list[MetricInvoice]
    lines: list[MetricInvoiceLine]


@dataclass(frozen=True)
class VisitorApp:
    """One visitor's app as Stripe knows it: whose it is and when its Product was created (unix seconds)."""

    session: str
    created: int


@dataclass(frozen=True)
class UpgradeSetup:
    """The Stripe objects behind the upgrade demo: one clock, one customer, one monthly subscription."""

    customer_name: str
    clock_id: str
    customer_id: str
    subscription_id: str
    item_id: str  # the subscription item that gets swapped to the yearly price
    session: str | None = None  # whose app this is; None is SafePlate


@dataclass(frozen=True)
class UpgradeLine:
    """One line of an invoice (or invoice preview) made by a plan change. Money is integer cents."""

    description: str  # Stripe's own words, e.g. "Unused time on SafePlate Pro after 14 Dec 2026"
    amount: int  # negative for a credit
    period_start: int  # unix seconds
    period_end: int
    proration: bool


@dataclass(frozen=True)
class UpgradePreview:
    lines: list[UpgradeLine]
    total: int
    currency: str


@dataclass(frozen=True)
class UpgradeInvoice:
    """The invoice Stripe really created when the plan changed; fee and net from its balance transaction."""

    invoice_id: str
    lines: list[UpgradeLine]
    total: int
    currency: str
    status: str
    fee: int
    net: int


def _upgrade_lines(invoice) -> list[UpgradeLine]:
    lines = []
    for line in invoice.lines.data:
        # Stripe flags prorations on the line's parent, not on the line itself.
        parent = getattr(getattr(line, "parent", None), "subscription_item_details", None)
        lines.append(UpgradeLine(
            description=line.description or "",
            amount=line.amount,
            period_start=line.period.start,
            period_end=line.period.end,
            proration=bool(getattr(parent, "proration", False)),
        ))
    return lines


def _clock_invoice(invoice) -> ClockInvoice:
    # An open invoice that has already been tried is a failed payment Stripe will retry.
    failed = invoice.status == "open" and invoice.attempt_count > 0
    return ClockInvoice(
        invoice_id=invoice.id,
        amount=invoice.amount_due,
        currency=invoice.currency,
        status="failed" if failed else invoice.status,
        billed_at=invoice.created,
        attempt_count=invoice.attempt_count,
        next_attempt_at=invoice.next_payment_attempt,
    )


class StripeGateway:
    """The only code that talks to Stripe's API. Tests replace it with a fake."""

    def __init__(self, api_key: str | None = None, client=None):
        if client is None:
            client = stripe.StripeClient(api_key, http_client=PatientHTTPClient(), max_network_retries=RATE_LIMIT_RETRIES)
        self._client = client

    def _product(self, session: str | None = None):
        # list() is consistent right after a write; search() can lag. Oldest match wins, as in the seed script.
        # A visitor's app is the product tagged with their session; SafePlate is the one with no session tag.
        products = self._client.v1.products.list(params={"active": True, "limit": 100})

        def mine_for(meta: dict) -> bool:
            if session is not None:
                return meta.get("session") == session
            return meta.get("app") == "safeplate" and "session" not in meta

        mine = [p for p in products.data if mine_for(p.metadata.to_dict() if p.metadata else {})]
        if not mine:
            raise ProductNotSeeded()
        return mine[-1]

    def list_plans(self, session: str | None = None) -> PlanCatalog:
        """The active recurring prices of SafePlate, or of the visitor's own app, read live from Stripe."""
        product = self._product(session)
        prices = self._client.v1.prices.list(
            params={"product": product.id, "active": True, "limit": 100}
        )
        plans = [
            Plan(price_id=p.id, interval=p.recurring.interval, amount=p.unit_amount, currency=p.currency)
            for p in prices.data
            if getattr(p, "recurring", None)
        ]
        return PlanCatalog(
            product_name=product.name,
            product_description=getattr(product, "description", None),
            plans=plans,
        )

    def set_prices(self, month: int, year: int, session: str | None = None) -> PlanCatalog:
        """Make these the live monthly and yearly prices. A Price cannot be edited, so a new amount is a
        new Price (or an archived one switched back on), and the others for that plan are archived."""
        product = self._product(session)
        tag = {"session": session, "app": "visitor"} if session else {"app": "safeplate"}
        everything = self._client.v1.prices.list(params={"product": product.id, "limit": 100}).data
        for interval, amount in (("month", month), ("year", year)):
            same_plan = [p for p in everything if getattr(p, "recurring", None) and p.recurring.interval == interval]
            wanted = next((p for p in same_plan if p.unit_amount == amount and p.currency == "usd"), None)
            if wanted is None:
                wanted = self._client.v1.prices.create(params={
                    "product": product.id, "unit_amount": amount, "currency": "usd",
                    "recurring": {"interval": interval}, "metadata": tag,
                })
            elif not wanted.active:
                self._client.v1.prices.update(wanted.id, params={"active": True})
            # Only after the new one is live, so there is never a moment with no plan to buy.
            for other in same_plan:
                if other.active and other.id != wanted.id:
                    self._client.v1.prices.update(other.id, params={"active": False})
        return self.list_plans(session)

    def create_app(self, session: str, name: str, month: int, yearly: bool) -> PlanCatalog:
        """A visitor's own Product with its Prices, all tagged with their session so nothing is shared.
        The product also remembers the prices it began with, so the playground can restore them."""
        tag = {"session": session, "app": "visitor"}
        amounts = [("month", month)] + ([("year", month * 10)] if yearly else [])
        remembered = {interval: str(amount) for interval, amount in amounts}
        product = self._client.v1.products.create(params={"name": name, "metadata": {**tag, **remembered}})
        for interval, amount in amounts:
            self._client.v1.prices.create(params={
                "product": product.id, "unit_amount": amount, "currency": "usd",
                "recurring": {"interval": interval}, "metadata": tag,
            })
        return self.list_plans(session)

    def original_prices(self, session: str) -> dict:
        """The monthly and yearly prices (in cents; yearly is None if there was none) the app was created with."""
        meta = self._product(session).metadata.to_dict()
        return {"month": int(meta["month"]), "year": int(meta["year"]) if meta.get("year") else None}

    def list_visitor_apps(self) -> list[VisitorApp]:
        """Every live visitor app, found from Stripe itself so a wiped database cannot hide one."""
        apps = []
        for p in self._client.v1.products.list(params={"active": True, "limit": 100}).auto_paging_iter():
            session = (p.metadata.to_dict() if p.metadata else {}).get("session")
            if session:
                apps.append(VisitorApp(session, p.created))
        return apps

    def delete_visitor_data(self, session: str) -> None:
        """Remove one visitor's footprint. Test clocks can be deleted, which deletes their customers and
        subscriptions too; Stripe will not delete a Product that has Prices, so the app is archived. Clocks go
        first: only a live app is found again, so a failed delete is retried by the next cleanup."""
        for clock in self._test_clocks():
            name = clock.name or ""
            # A visitor's run clock is "Money Map run <id>@<session> <lane>", an upgrade clock ends with the
            # session, and their first customer's clock is named for the session alone.
            if (
                f"@{session} " in name
                or (name.startswith(self.UPGRADE_CLOCK_PREFIX) and name.endswith(f" {session}"))
                or name == f"{self.FIRST_CLOCK_PREFIX}{session}"
            ):
                self._client.v1.test_helpers.test_clocks.delete(clock.id)
        for p in self._client.v1.products.list(params={"active": True, "limit": 100}).auto_paging_iter():
            if (p.metadata.to_dict() if p.metadata else {}).get("session") != session:
                continue
            prices = self._client.v1.prices.list(params={"product": p.id, "active": True, "limit": 100})
            for price in prices.auto_paging_iter():
                self._client.v1.prices.update(price.id, params={"active": False})
            self._client.v1.products.update(p.id, params={"active": False})

    def _test_clocks(self) -> list:
        """Every test clock in the sandbox, read in full before anything is deleted from the list."""
        return list(self._client.v1.test_helpers.test_clocks.list(params={"limit": 100}).auto_paging_iter())

    # Scenario runs: one test clock per customer lane, created fresh for every Play.
    RUN_CLOCK_PREFIX = "Money Map run "
    RUN_START = 1796083200  # 2026-12-01 00:00 UTC, the same for every run
    GOOD_CARD = "pm_card_visa"
    DECLINING_CARD = "pm_card_chargeCustomerFail"  # attaches fine, every charge is declined

    def create_run_clocks(self, run_id: str, lanes: list[dict], session: str | None = None) -> list[RunLane]:
        prices = {p.interval: p.price_id for p in self.list_plans(session).plans}
        tag = {"session": session} if session else {}
        handles = []
        for lane in lanes:
            clock = self._client.v1.test_helpers.test_clocks.create(
                params={
                    "frozen_time": self.RUN_START,
                    "name": f"{self.RUN_CLOCK_PREFIX}{run_id}{f'@{session}' if session else ''} {lane['name']}",
                }
            )
            customer = self._client.v1.customers.create(
                params={
                    "name": lane["name"],
                    "email": f"{lane['name'].lower()}@example.com",
                    "test_clock": clock.id,
                    "payment_method": self.GOOD_CARD,
                    "invoice_settings": {"default_payment_method": self.GOOD_CARD},
                    "metadata": tag,
                }
            )
            sub = self._client.v1.subscriptions.create(
                params={"customer": customer.id, "items": [{"price": prices[lane["interval"]]}], "metadata": tag}
            )
            handles.append(RunLane(lane["name"], lane["interval"], clock.id, customer.id, sub.id))
        return handles

    # A visitor's added customers: made at the checkout time, subscribed only when they join.
    def create_lane_customer(self, run_id: str, name: str, session: str, anchor: int) -> tuple[str, str]:
        """Their own clock (Stripe allows three customers on one) and a customer with a good card."""
        clock = self._client.v1.test_helpers.test_clocks.create(
            params={"frozen_time": anchor, "name": f"{self.RUN_CLOCK_PREFIX}{run_id}@{session} {name}"}
        )
        customer = self._client.v1.customers.create(
            params={
                "name": name,
                "email": _email(name),
                "test_clock": clock.id,
                "payment_method": self.GOOD_CARD,
                "invoice_settings": {"default_payment_method": self.GOOD_CARD},
                "metadata": {"session": session},
            }
        )
        return clock.id, customer.id

    def subscribe_lane(self, customer_id: str, interval: str, session: str, anchor: int, starts_at: int) -> str:
        """Subscribe a customer whose clock stands at `starts_at`, so Stripe charges them that day.

        Where that month has no checkout day (a 31st in February) the renewals are told the real day, or
        Stripe would keep the shorter one and bill in the wrong column from then on."""
        params = {
            "customer": customer_id, "items": [{"price": self._price_id(interval, session)}],
            "metadata": {"session": session},
        }
        first, start = (datetime.fromtimestamp(t, tz=timezone.utc) for t in (anchor, starts_at))
        if interval == "month" and start.day < first.day:
            params["billing_cycle_anchor_config"] = {
                "day_of_month": first.day, "hour": first.hour, "minute": first.minute, "second": first.second,
            }
        return self._client.v1.subscriptions.create(params=params).id

    def apply_card_fail(self, customer_id: str, subscription_id: str | None = None) -> None:
        """From now on every charge for this customer is declined."""
        self._use_card(self.DECLINING_CARD, customer_id, subscription_id)

    def apply_good_card(self, customer_id: str, subscription_id: str | None = None) -> None:
        """From now on charges for this customer succeed again."""
        self._use_card(self.GOOD_CARD, customer_id, subscription_id)

    def _use_card(self, card: str, customer_id: str, subscription_id: str | None) -> None:
        """A Subscription's own default card wins over its Customer's. Checkout saves one there, so for a
        customer who came through Checkout the subscription is the one to change."""
        method = self._client.v1.payment_methods.attach(card, params={"customer": customer_id})
        if subscription_id:
            self._client.v1.subscriptions.update(subscription_id, params={"default_payment_method": method.id})
        else:
            self._client.v1.customers.update(customer_id, params={"invoice_settings": {"default_payment_method": method.id}})

    def next_retry_at(self, customer_id: str) -> int:
        """When Stripe will try the customer's open invoice again. Stripe picks it, so it is read, never assumed."""
        invoices = self._client.v1.invoices.list(params={"customer": customer_id, "status": "open", "limit": 1})
        retry = invoices.data[0].next_payment_attempt if invoices.data else None
        if retry is None:
            raise RuntimeError("Stripe has no retry scheduled: the declined payment is not waiting for another attempt.")
        return retry

    def cancel_subscription(self, subscription_id: str) -> None:
        self._client.v1.subscriptions.cancel(subscription_id)

    def advance_run_clock(self, clock_id: str, frozen_time: int) -> None:
        self._client.v1.test_helpers.test_clocks.advance(clock_id, params={"frozen_time": frozen_time})

    def run_clock_ready(self, clock_id: str) -> bool:
        status = self._client.v1.test_helpers.test_clocks.retrieve(clock_id).status
        if status == "internal_failure":
            raise RuntimeError("Stripe could not advance the test clock.")
        return status == "ready"

    def run_clock_time(self, clock_id: str) -> int:
        return self._client.v1.test_helpers.test_clocks.retrieve(clock_id).frozen_time

    def read_run_lane(self, customer_id: str) -> LaneReading:
        subs = self._client.v1.subscriptions.list(params={"customer": customer_id, "status": "all", "limit": 1})
        invoices = self._client.v1.invoices.list(params={"customer": customer_id, "limit": 100})
        readings = []
        for inv in sorted(invoices.data, key=lambda i: i.created):
            base = _clock_invoice(inv)
            fee, net = self._fee_and_net(inv) if inv.status == "paid" and inv.amount_paid > 0 else (0, 0)
            readings.append(RunInvoice(
                invoice_id=base.invoice_id, amount=base.amount, currency=base.currency, status=base.status,
                billed_at=base.billed_at, attempt_count=base.attempt_count,
                next_attempt_at=base.next_attempt_at, fee=fee, net=net,
            ))
        found = subs.data[0] if subs.data else None
        return LaneReading(
            invoices=readings, subscription_status=found.status if found else "none",
            subscription_id=found.id if found else None,
        )

    def _fee_and_net(self, invoice) -> tuple[int, int]:
        """Invoice -> payment -> charge -> balance transaction. A paid invoice never changes, so remember it."""
        cache = self.__dict__.setdefault("_fee_cache", {})
        if invoice.id not in cache:
            payments = self._client.v1.invoice_payments.list(params={"invoice": invoice.id, "limit": 1})
            intent = self._client.v1.payment_intents.retrieve(
                payments.data[0].payment.payment_intent, params={"expand": ["latest_charge.balance_transaction"]}
            )
            txn = intent.latest_charge.balance_transaction
            cache[invoice.id] = (txn.fee, txn.net)
        return cache[invoice.id]

    def read_run_metrics(self, run_id: str | None = None) -> RunMetrics:
        """Subscriptions and invoices of one run's customers, for the founder metrics.

        With no run id: SafePlate's newest run (each Play deletes the one before it). A visitor's clocks are
        named `run_id@session`, so they are never mistaken for SafePlate's, and are read by their run id.
        """
        clocks = [
            c for c in self._client.v1.test_helpers.test_clocks.list(params={"limit": 100}).auto_paging_iter()
            if (c.name or "").startswith(self.RUN_CLOCK_PREFIX)
        ]

        def run_of(clock) -> str:
            return clock.name[len(self.RUN_CLOCK_PREFIX):].split(" ")[0].split("@")[0]

        if run_id is None:
            clocks = [c for c in clocks if "@" not in c.name[len(self.RUN_CLOCK_PREFIX):].split(" ")[0]]
        if not clocks:
            return RunMetrics([], [], [])

        latest = run_id or run_of(max(clocks, key=lambda c: c.created))
        return self._metrics_of([c for c in clocks if run_of(c) == latest])

    def read_clock_metrics(self, clock_ids: list[str]) -> RunMetrics:
        """The same for named clocks: a visitor's year, one clock for each of their customers."""
        return self._metrics_of([self._client.v1.test_helpers.test_clocks.retrieve(i) for i in clock_ids])

    def _metrics_of(self, clocks: list) -> RunMetrics:
        subscriptions, invoices, lines = [], [], []
        for clock in clocks:
            customers = self._client.v1.customers.list(params={"test_clock": clock.id, "limit": 100})
            for customer in customers.data:
                subs = self._client.v1.subscriptions.list(params={"customer": customer.id, "status": "all", "limit": 100})
                for sub in subs.data:
                    item = sub["items"].data[0]
                    subscriptions.append(MetricSubscription(
                        subscription_id=sub.id, customer_id=customer.id, customer_name=customer.name or customer.id,
                        status=sub.status, interval=item.price.recurring.interval,
                        amount=item.price.unit_amount * (item.quantity or 1), currency=sub.currency,
                        started_at=sub.start_date, canceled_at=sub.canceled_at, clock_time=clock.frozen_time,
                    ))
                for inv in self._client.v1.invoices.list(params={"customer": customer.id, "limit": 100}).data:
                    fee, net = self._fee_and_net(inv) if inv.status == "paid" and inv.amount_paid > 0 else (0, 0)
                    invoices.append(MetricInvoice(
                        invoice_id=inv.id, customer_id=customer.id, status=inv.status, total=inv.total,
                        amount_paid=inv.amount_paid, currency=inv.currency, created=inv.created,
                        attempt_count=inv.attempt_count, fee=fee, net=net,
                    ))
                    lines.extend(
                        MetricInvoiceLine(line.id, inv.id, line.amount, inv.currency) for line in inv.lines.data
                    )
        return RunMetrics(subscriptions, invoices, lines)

    def delete_run_clocks(self, run_id: str) -> None:
        for clock in self._test_clocks():
            name = clock.name or ""
            # "run_id Lane" for SafePlate, "run_id@session Lane" for a visitor.
            if name.startswith(f"{self.RUN_CLOCK_PREFIX}{run_id} ") or name.startswith(f"{self.RUN_CLOCK_PREFIX}{run_id}@"):
                self._client.v1.test_helpers.test_clocks.delete(clock.id)

    # Upgrade demo: one clock, frozen on the same date as every run, left at the start of the period.
    UPGRADE_CLOCK_PREFIX = "Money Map upgrade "
    UPGRADE_CUSTOMER = "Priya"

    def _price_id(self, interval: str, session: str | None = None) -> str:
        return next(p.price_id for p in self.list_plans(session).plans if p.interval == interval)

    def create_upgrade_customer(
        self, upgrade_id: str, session: str | None = None, name: str = UPGRADE_CUSTOMER
    ) -> UpgradeSetup:
        # A visitor's clock carries their session in its name, so cleanup can find it and nobody else's.
        suffix = f" {session}" if session else ""
        tag = {"session": session} if session else {}
        clock = self._client.v1.test_helpers.test_clocks.create(
            params={"frozen_time": self.RUN_START, "name": f"{self.UPGRADE_CLOCK_PREFIX}{upgrade_id}{suffix}"}
        )
        customer = self._client.v1.customers.create(
            params={
                "name": name,
                "email": _email(name),
                "test_clock": clock.id,
                "payment_method": self.GOOD_CARD,
                "invoice_settings": {"default_payment_method": self.GOOD_CARD},
                "metadata": tag,
            }
        )
        sub = self._client.v1.subscriptions.create(
            params={
                "customer": customer.id, "items": [{"price": self._price_id("month", session)}], "metadata": tag,
            }
        )
        return UpgradeSetup(name, clock.id, customer.id, sub.id, sub.items.data[0].id, session)

    def _swap_to_yearly(self, item_id: str, proration_date: int, session: str | None = None) -> dict:
        # No billing_cycle_anchor: Stripe keeps the renewal date on the 1st and prorates the yearly price.
        return {
            "items": [{"id": item_id, "price": self._price_id("year", session)}],
            "proration_behavior": "always_invoice",
            "proration_date": proration_date,
        }

    def preview_upgrade(self, setup: UpgradeSetup, proration_date: int) -> UpgradePreview:
        """The invoice Stripe would create if the customer switched to yearly at `proration_date`.

        Stripe accepts a date later than the clock's time, so the clock never has to move to preview."""
        preview = self._client.v1.invoices.create_preview(
            params={
                "customer": setup.customer_id,
                "subscription": setup.subscription_id,
                "subscription_details": self._swap_to_yearly(setup.item_id, proration_date, setup.session),
            }
        )
        return UpgradePreview(lines=_upgrade_lines(preview), total=preview.total, currency=preview.currency)

    def apply_upgrade(self, setup: UpgradeSetup, proration_date: int) -> UpgradeInvoice:
        """Switch the subscription to yearly and read back the invoice Stripe made for it."""
        params = self._swap_to_yearly(setup.item_id, proration_date, setup.session)
        sub = self._client.v1.subscriptions.update(
            setup.subscription_id, params={**params, "payment_behavior": "error_if_incomplete"}
        )
        invoice = self._client.v1.invoices.retrieve(sub.latest_invoice)
        paid = invoice.status == "paid" and invoice.amount_paid > 0
        fee, net = self._fee_and_net(invoice) if paid else (0, 0)
        return UpgradeInvoice(
            invoice_id=invoice.id, lines=_upgrade_lines(invoice), total=invoice.total,
            currency=invoice.currency, status=invoice.status, fee=fee, net=net,
        )

    def delete_upgrade_clocks(self, session: str | None = None) -> None:
        """Deleting a clock deletes its customer and subscription too. Only the caller's own: SafePlate's
        clocks are named with just an id, a visitor's end with their session."""
        for clock in self._test_clocks():
            name = clock.name or ""
            if not name.startswith(self.UPGRADE_CLOCK_PREFIX):
                continue
            mine = name.endswith(f" {session}") if session else " " not in name[len(self.UPGRADE_CLOCK_PREFIX):]
            if mine:
                self._client.v1.test_helpers.test_clocks.delete(clock.id)

    def list_payouts(self) -> list[PayoutRecord]:
        return [
            PayoutRecord(
                payout_id=p.id, amount=p.amount, currency=p.currency, created=p.created,
                arrival_date=p.arrival_date, status=p.status,
            )
            for p in self._client.v1.payouts.list(params={"limit": 100}).auto_paging_iter()
        ]

    def _customer_charges(self, customers: set[str]) -> list:
        """The charges of these customers, each with its balance transaction. A customer Stripe no longer has
        (a deleted test clock takes its customers with it) has nothing to give, and must not stop the others."""
        charges = []
        for customer in sorted(customers):
            try:
                page = self._client.v1.charges.list(
                    params={"customer": customer, "limit": 100, "expand": ["data.balance_transaction"]}
                )
                charges.extend(page.auto_paging_iter())
            except InvalidRequestError:
                continue
        return charges

    def _billed_at(self, customers: set[str]) -> dict[str, int]:
        """When each payment was billed on the sandbox clock, by payment intent.

        Stripe stamps a balance transaction with real time, so a year played on a test clock all lands in the
        month it was played. The invoice carries the simulated date, which is the one the founder should see."""
        billed = {}
        for customer in sorted(customers):
            try:
                page = self._client.v1.invoices.list(params={"customer": customer, "limit": 100, "expand": ["data.payments"]})
                for invoice in page.auto_paging_iter():
                    for p in invoice.payments.data:
                        if p.payment.type == "payment_intent":
                            billed[p.payment.payment_intent] = invoice.created
            except InvalidRequestError:
                continue
        return billed

    @staticmethod
    def _balance_txn(t, source_id) -> BalanceTxn:
        return BalanceTxn(
            txn_id=t.id, type=t.type, category=t.reporting_category, amount=t.amount, fee=t.fee, net=t.net,
            currency=t.currency, created=t.created, available_on=t.available_on,
            description=getattr(t, "description", None), source_id=source_id,
        )

    def list_balance_transactions(
        self, only_customers: set[str] | None = None, exclude_customers: set[str] | None = None
    ) -> list[BalanceTxn]:
        """The balance transactions. A payout is one of them: the row that moves its amount out of the balance.

        Stripe has one ledger for the whole sandbox, so a transaction is claimed through its charge's customer.
        `only_customers` (a visitor's view) asks Stripe for just those customers' charges, never the whole ledger.
        `exclude_customers` (SafePlate's view) reads the ledger as before and drops those customers' charges,
        keeping everything else, payouts included.
        """
        if only_customers is not None:
            return self._dated_by_invoice(only_customers)
        if exclude_customers is None:
            return [self._balance_txn(t, getattr(t, "source", None)) for t in self._ledger()]
        return self._safeplate_ledger(exclude_customers)

    def _ledger(self, expand_source: bool = False):
        params = {"limit": 100, **({"expand": ["data.source"]} if expand_source else {})}
        return self._client.v1.balance_transactions.list(params=params).auto_paging_iter()

    def _dated_by_invoice(self, customers: set[str]) -> list[BalanceTxn]:
        """These customers' charges, each dated by its invoice on the sandbox clock instead of the real ledger time."""
        billed = self._billed_at(customers)
        rows = []
        for c in self._customer_charges(customers):
            if c.balance_transaction is None:
                continue  # a payment that failed moved no money, so it has no place in the ledger
            row = self._balance_txn(c.balance_transaction, c.id)
            rows.append(replace(row, created=billed.get(getattr(c, "payment_intent", None), row.created)))
        return rows

    def _safeplate_customers(self) -> set[str]:
        """The customers SafePlate's ledger should show: the ones with no clock (seeded payments), the newest
        SafePlate year, and its upgrade demo. Visitors' clocks and the years played before are not SafePlate's.
        Stripe's plain customer list leaves out a clock's customers, so each clock is asked for its own."""
        keep = {c.id for c in self._client.v1.customers.list(params={"limit": 100}).auto_paging_iter()}
        clocks = list(self._client.v1.test_helpers.test_clocks.list(params={"limit": 100}).auto_paging_iter())
        runs = [c for c in clocks if (c.name or "").startswith(self.RUN_CLOCK_PREFIX) and "@" not in c.name]
        newest = max(runs, key=lambda c: c.created).name.split(" ")[3] if runs else None  # "Money Map run <id> <Lane>"
        for clock in clocks:
            name = clock.name or ""
            if name.startswith(self.UPGRADE_CLOCK_PREFIX):
                mine = " " not in name[len(self.UPGRADE_CLOCK_PREFIX):]
            else:
                mine = clock in runs and name.split(" ")[3] == newest
            if mine:
                params = {"test_clock": clock.id, "limit": 100}
                keep |= {c.id for c in self._client.v1.customers.list(params=params).auto_paging_iter()}
        return keep

    def _safeplate_ledger(self, visitors_customers: set[str]) -> list[BalanceTxn]:
        """SafePlate's ledger: the whole sandbox's, without the visitors' apps, and with a played year read once.

        Each Play deletes the clock before it, and that deletes its customers, so a charge whose customer is gone
        belongs to a year nobody can look at any more: it is left out, as it is for a visitor. The charges of
        customers that still exist are dated by their invoices, so the year spans its twelve months. Everything
        that has no customer (the seeded payments, a refund, a dispute, the payouts) keeps its real date."""
        claimed = {c.id for c in self._customer_charges(visitors_customers)} if visitors_customers else set()
        rows = []
        for t in self._ledger(expand_source=True):
            source = getattr(t, "source", None)
            source_id = source if isinstance(source, str) or source is None else source.id
            customer = None if isinstance(source, str) or source is None else getattr(source, "customer", None)
            if source_id not in claimed and not customer:
                rows.append(self._balance_txn(t, source_id))
        alive = self._safeplate_customers()
        return rows + self._dated_by_invoice(alive - visitors_customers)

    # The visitor's paying customer, on a clock of their own. Not named like a run clock: metrics read those.
    FIRST_CLOCK_PREFIX = "Money Map first "

    def create_first_customer(self, session: str, now: int) -> str:
        """Made before Checkout, because Stripe only puts a customer on a clock when it creates them. No email
        and no card: the visitor types both into Checkout."""
        clock = self._client.v1.test_helpers.test_clocks.create(
            params={"frozen_time": now, "name": f"{self.FIRST_CLOCK_PREFIX}{session}"}
        )
        customer = self._client.v1.customers.create(params={"test_clock": clock.id, "metadata": {"session": session}})
        return customer.id

    def delete_older_first_clocks(self, session: str, keep_clock_id: str) -> None:
        """Once a payment lands, the customer it replaces and any earlier unpaid checkout go. A checkout
        opened after the paid one stays: it may still be paid."""
        mine = [c for c in self._test_clocks() if c.name == f"{self.FIRST_CLOCK_PREFIX}{session}"]
        kept = next((c for c in mine if c.id == keep_clock_id), None)
        if kept is None:
            return
        for clock in mine:
            if clock.id != kept.id and clock.created <= kept.created:
                self._client.v1.test_helpers.test_clocks.delete(clock.id)

    def create_checkout_session(
        self, price_id: str, success_url: str, cancel_url: str, session: str | None = None, customer: str | None = None
    ) -> str:
        tag = {"session": session} if session else {}
        # An existing customer keeps its own name unless Checkout is told it may write the typed one.
        buyer = {"customer": customer, "customer_update": {"name": "auto"}} if customer else {}
        checkout = self._client.v1.checkout.sessions.create(
            params={
                **buyer,
                "mode": "subscription",
                "line_items": [{"price": price_id, "quantity": 1}],
                "success_url": success_url,
                "cancel_url": cancel_url,
                "metadata": tag,
                "subscription_data": {"metadata": tag},
                # Shown beside the Pay button, so nobody has to guess a card number.
                "custom_text": {
                    "submit": {
                        "message": "Test mode: use card 4242 4242 4242 4242, any future expiry (like 12/34) and any 3 digit CVC. No real money moves."
                    }
                },
            }
        )
        return checkout.url

    def get_payment_details(self, session_id: str) -> PaymentDetails:
        """Follow session -> invoice -> payment -> charge -> balance transaction."""
        try:
            session = self._client.v1.checkout.sessions.retrieve(
                session_id, params={"expand": ["line_items"]}
            )
        except InvalidRequestError as e:
            if getattr(e, "code", None) == "resource_missing":
                raise PaymentNotFound(session_id) from e
            raise
        if getattr(session, "payment_status", None) != "paid":
            raise PaymentNotFound(session_id)
        payments = self._client.v1.invoice_payments.list(
            params={"invoice": session.invoice, "limit": 1}
        )
        payment_intent_id = payments.data[0].payment.payment_intent
        intent = self._client.v1.payment_intents.retrieve(
            payment_intent_id, params={"expand": ["latest_charge.balance_transaction"]}
        )
        charge = intent.latest_charge
        txn = charge.balance_transaction
        # Stripe SDK objects are not dicts: read with attributes, tolerate absent ones.
        card = getattr(getattr(charge, "payment_method_details", None), "card", None)
        details = getattr(session, "customer_details", None)
        billing = getattr(charge, "billing_details", None)
        line_items = getattr(getattr(session, "line_items", None), "data", None) or []
        recurring = getattr(getattr(line_items[0], "price", None), "recurring", None) if line_items else None
        return PaymentDetails(
            session_id=session.id,
            payment_intent_id=intent.id,
            customer_name=getattr(details, "name", None) or getattr(billing, "name", None),
            customer_email=getattr(details, "email", None),
            card_brand=getattr(card, "brand", None),
            card_last4=getattr(card, "last4", None),
            currency=txn.currency,
            interval=getattr(recurring, "interval", None),
            gross=txn.amount,
            fee=txn.fee,
            net=txn.net,
            paid_at=charge.created,
            available_on=txn.available_on,
            session=getattr(getattr(session, "metadata", None), "session", None),
            customer_id=getattr(session, "customer", None),
            subscription_id=getattr(session, "subscription", None),
        )

    def read_first_customer(self, customer_id: str) -> FirstClock | None:
        """Nothing unless the customer still exists and sits on a first customer's clock."""
        try:
            customer = self._client.v1.customers.retrieve(customer_id, params={"expand": ["test_clock"]})
        except InvalidRequestError as e:
            if getattr(e, "code", None) == "resource_missing":
                return None
            raise
        clock = getattr(customer, "test_clock", None)
        if getattr(customer, "deleted", False) or clock is None or not clock.name.startswith(self.FIRST_CLOCK_PREFIX):
            return None
        # customer.created is the clock's time when it was made; clock.frozen_time moves with every Play.
        return FirstClock(clock_id=clock.id, created=clock.created, anchor=customer.created)
