"""Where the money goes, metrics and playground for a visitor's own app, with nobody else's data in them."""

from tests.flow_data import charge
from tests.test_apps import A, B, create
from tests.test_apps_scoping import as_visitor, first_year, pay_first_dollar


def year(*cancels):
    """SafePlate's three customers; `cancels` are the months in which each cancels (None for never)."""
    names = ("Priya", "Marco", "Lena")
    intervals = ("month", "year", "month")
    lanes = []
    for name, interval, month in zip(names, intervals, cancels or (None, None, None)):
        events = [{"month": month, "type": "cancel"}] if month else []
        lanes.append({"name": name, "interval": interval, "events": events})
    return {"lanes": lanes}


def my_year(cancel=None):
    """A visitor's year: their first customer, who may cancel in month `cancel`."""
    return first_year(*([{"month": cancel, "type": "cancel"}] if cancel else []))


def play_and_ingest(client, session, scenario):
    assert as_visitor(client, session, "post", "/time-machine/runs", json=scenario).status_code == 200
    assert as_visitor(client, session, "post", "/ingest").status_code == 200


def pay_and_play(client, stripe_fake, session, cancel=None):
    customer = pay_first_dollar(client, stripe_fake, session)
    play_and_ingest(client, session, my_year(cancel))
    return customer


def metrics(client, session):
    return as_visitor(client, session, "get", "/metrics").json()


def cancelled(client, session):
    return sum(m["cancelled_subscribers"] for m in metrics(client, session)["months"])


# Metrics and playground

def test_each_visitors_metrics_are_built_from_their_own_year(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    pay_and_play(client, stripe_fake, A, cancel=3)
    pay_and_play(client, stripe_fake, B)

    assert metrics(client, A)["customers"] == 1
    assert metrics(client, B)["customers"] == 1
    assert cancelled(client, A) == 1
    assert cancelled(client, B) == 0


def test_a_visitors_year_never_reaches_safeplate_and_safeplates_never_reaches_them(client, stripe_fake):
    create(client, A, name="TaskTide")
    pay_and_play(client, stripe_fake, A, cancel=3)
    assert metrics(client, None) == {"currency": "usd", "customers": 0, "months": []}

    play_and_ingest(client, None, year())
    assert cancelled(client, None) == 0
    assert cancelled(client, A) == 1  # still theirs, untouched by SafePlate's ingest


def test_the_playground_lists_only_your_own_customers(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    pay_and_play(client, stripe_fake, A)
    assert as_visitor(client, B, "get", "/playground").json()["customers"] == []
    assert as_visitor(client, None, "get", "/playground").json()["customers"] == []
    assert len(as_visitor(client, A, "get", "/playground").json()["customers"]) == 1


# Where the money goes: Stripe has one ledger, so each balance transaction is claimed by its customer

def test_a_visitors_charges_appear_in_their_flow_and_not_in_safeplates(client, stripe_fake):
    create(client, A, name="TaskTide")
    visitor_customer = pay_first_dollar(client, stripe_fake, A)
    assert as_visitor(client, A, "post", "/time-machine/runs", json=my_year()).status_code == 200
    stripe_fake.balance_txns = [charge(1), charge(2)]
    stripe_fake.txn_customers = {"txn_charge_1": visitor_customer}  # charge 2 is SafePlate's

    as_visitor(client, A, "post", "/ingest")
    as_visitor(client, None, "post", "/ingest")

    mine = as_visitor(client, A, "get", "/flow", params={"month": "2026-11"}).json()
    safeplate = as_visitor(client, None, "get", "/flow", params={"month": "2026-11"}).json()
    assert mine["charged"] == 900 and mine["counts"]["charges"] == 1
    assert safeplate["charged"] == 900 and safeplate["counts"]["charges"] == 1
    assert as_visitor(client, A, "get", "/flow/months").json() == {"months": ["2026-11"]}


def test_a_payment_made_through_checkout_is_claimed_by_the_visitor_it_was_tagged_with(client, stripe_fake):
    from dataclasses import replace

    from tests.conftest import completed_event, deliver
    from tests.test_webhook import FIRST_PAYMENT

    create(client, A, name="TaskTide")
    stripe_fake.payments["cs_test_1"] = replace(FIRST_PAYMENT, session=A, customer_id="cus_checkout")
    assert deliver(client, completed_event("evt_visitor", "cs_test_1")).status_code == 200
    stripe_fake.balance_txns = [charge(1), charge(2)]
    stripe_fake.txn_customers = {"txn_charge_1": "cus_checkout"}  # charge 2 is SafePlate's

    as_visitor(client, A, "post", "/ingest")
    as_visitor(client, None, "post", "/ingest")

    assert as_visitor(client, A, "get", "/flow", params={"month": "2026-11"}).json()["counts"]["charges"] == 1
    assert as_visitor(client, None, "get", "/flow", params={"month": "2026-11"}).json()["counts"]["charges"] == 1
    assert as_visitor(client, A, "get", "/flow/transactions", params={"month": "2026-11", "step": "charges"}).json()["rows"][0]["txn_id"] == "txn_charge_1"


def test_a_visitor_has_no_payouts_because_stripe_pays_out_the_whole_account(client, stripe_fake):
    from tests.flow_data import november

    create(client, A, name="TaskTide")
    customer = pay_first_dollar(client, stripe_fake, A)
    as_visitor(client, A, "post", "/time-machine/runs", json=my_year())
    stripe_fake.balance_txns, stripe_fake.payouts = november()
    stripe_fake.txn_customers = {t.txn_id: customer for t in stripe_fake.balance_txns if t.category == "charge"}

    as_visitor(client, A, "post", "/ingest")

    mine = as_visitor(client, A, "get", "/flow", params={"month": "2026-11"}).json()
    assert mine["paid_out"] == 0 and mine["payouts"] == []
    assert mine["on_the_way"] == mine["net"] > 0


def test_playing_a_year_refreshes_the_ledger_with_no_manual_refresh(client, stripe_fake):
    from tests.flow_data import november

    create(client, A, name="TaskTide")
    customer = pay_first_dollar(client, stripe_fake, A)
    stripe_fake.balance_txns, stripe_fake.payouts = november()
    stripe_fake.txn_customers = {t.txn_id: customer for t in stripe_fake.balance_txns if t.category == "charge"}

    assert as_visitor(client, A, "post", "/time-machine/runs", json=my_year()).status_code == 200  # no /ingest call

    mine = as_visitor(client, A, "get", "/flow", params={"month": "2026-11"}).json()
    assert mine["counts"]["charges"] > 0
