"""Where the money goes, metrics and playground for a visitor's own app, with nobody else's data in them."""

from tests.flow_data import charge
from tests.test_apps import A, B, create
from tests.test_apps_scoping import as_visitor, first_year, pay_first_dollar


def my_year(cancel=None):
    """A visitor's year: their first customer, who may cancel in month `cancel`."""
    return first_year(*([{"month": cancel, "type": "leave"}] if cancel else []))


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


def test_the_playground_lists_only_your_own_customers(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    pay_and_play(client, stripe_fake, A)
    assert as_visitor(client, B, "get", "/playground").json()["customers"] == []
    assert len(as_visitor(client, A, "get", "/playground").json()["customers"]) == 1


# Where the money goes: Stripe has one ledger, so each balance transaction is claimed by its customer

def test_each_visitors_charges_appear_only_in_their_own_flow(client, stripe_fake):
    create(client, A, name="TaskTide")
    create(client, B, name="Lumen")
    mine = pay_first_dollar(client, stripe_fake, A)
    theirs = pay_first_dollar(client, stripe_fake, B)
    stripe_fake.balance_txns = [charge(1), charge(2)]
    stripe_fake.txn_customers = {"txn_charge_1": mine, "txn_charge_2": theirs}
    for session in (A, B):
        play_and_ingest(client, session, my_year())

    for session, txn in ((A, "txn_charge_1"), (B, "txn_charge_2")):
        rows = as_visitor(client, session, "get", "/flow/transactions", params={"month": "2026-11", "step": "charges"})
        assert [r["txn_id"] for r in rows.json()["rows"]] == [txn]
    assert as_visitor(client, A, "get", "/flow/months").json() == {"months": ["2026-11"]}


def test_playing_a_year_refreshes_the_ledger_with_no_manual_refresh(client, stripe_fake):
    create(client, A, name="TaskTide")
    customer = pay_first_dollar(client, stripe_fake, A)
    stripe_fake.balance_txns = [charge(1)]
    stripe_fake.txn_customers = {"txn_charge_1": customer}

    assert as_visitor(client, A, "post", "/time-machine/runs", json=my_year()).status_code == 200  # no /ingest call

    mine = as_visitor(client, A, "get", "/flow", params={"month": "2026-11"}).json()
    assert mine["counts"]["charges"] > 0
