import dataclasses

import pytest

from api.flow import ModelsFailed
from tests.conftest import lane
from tests.flow_data import charge, november_charges


@pytest.fixture
def ledger(visitor, stripe_fake):
    """A visitor with a finished year. `ledger(txns)` makes these their first customer's, and reads Stripe again."""
    assert visitor.post("/time-machine/runs", json={"lanes": [lane("Priya")]}).status_code == 200

    def read(txns):
        stripe_fake.balance_txns = txns
        stripe_fake.txn_customers = {t.txn_id: "cus_first_1" for t in txns}
        assert visitor.post("/ingest").status_code == 200
        return visitor

    return read


@pytest.fixture
def november_flow(ledger):
    return ledger(november_charges())


def test_a_months_flow_is_what_was_charged_what_stripe_kept_and_what_is_left(november_flow):
    flow = november_flow.get("/flow", params={"month": "2026-11"}).json()

    assert flow == {
        "month": "2026-11", "currency": "usd",
        "charged": 9000,  # ten $9 charges
        "fees": -560,  # ten 2.9% + 30c fees
        "net": 8440,
        "counts": {"charges": 10, "fees": 10},
    }


def test_a_month_with_nothing_in_it_is_all_zeros(november_flow):
    flow = november_flow.get("/flow", params={"month": "2026-10"}).json()

    assert (flow["charged"], flow["fees"], flow["net"]) == (0, 0, 0)


def test_before_anything_is_ingested_the_flow_is_empty_not_an_error(visitor):
    flow = visitor.get("/flow", params={"month": "2026-11"})

    assert flow.status_code == 200 and flow.json()["net"] == 0


def test_months_with_activity_come_newest_first(ledger):
    client = ledger([charge(1, day=5), dataclasses.replace(charge(2), created=charge(2).created + 40 * 86400)])

    assert client.get("/flow/months").json() == {"months": ["2026-12", "2026-11"]}


@pytest.mark.parametrize("step, count, total", [("charges", 10, 9000), ("fees", 10, -560)])
def test_clicking_a_step_lists_the_transactions_behind_it_and_they_add_up(november_flow, step, count, total):
    body = november_flow.get("/flow/transactions", params={"month": "2026-11", "step": step}).json()

    assert body["step"] == step and len(body["rows"]) == count
    assert sum(row["amount"] for row in body["rows"]) == total == body["total"]
    assert {"txn_id", "amount", "created", "description", "type"} <= body["rows"][0].keys()


def test_the_fee_step_shows_which_charge_each_fee_was_taken_from(november_flow):
    rows = november_flow.get("/flow/transactions", params={"month": "2026-11", "step": "fees"}).json()["rows"]

    assert {r["txn_id"] for r in rows} == {f"txn_charge_{n}" for n in range(1, 11)}
    assert {r["amount"] for r in rows} == {-56}


@pytest.mark.parametrize("step", ["tips", "refunds", "disputes", "payouts"])
def test_an_unknown_step_is_rejected(november_flow, step):
    assert november_flow.get("/flow/transactions", params={"month": "2026-11", "step": step}).status_code == 422


def test_an_unknown_month_is_rejected(november_flow):
    assert november_flow.get("/flow", params={"month": "November"}).status_code == 422


def test_ingesting_again_after_stripe_changes_updates_the_flow(ledger):
    client = ledger([charge(1)])
    assert client.get("/flow", params={"month": "2026-11"}).json()["charged"] == 900

    ledger([charge(1), charge(2)])

    assert client.get("/flow", params={"month": "2026-11"}).json()["charged"] == 1800


def test_the_models_check_their_own_totals_and_fail_loudly_when_they_do_not_add_up(ledger):
    wrong = dataclasses.replace(charge(1), net=1)  # a net that is not amount minus fee can never be right

    with pytest.raises(ModelsFailed, match="net_is_amount_minus_fee"):
        ledger([wrong])
