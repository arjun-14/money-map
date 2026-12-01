import dataclasses

import pytest

from api.db import connect
from api.flow import ModelsFailed, build_models
from tests.flow_data import charge, november


@pytest.fixture
def november_flow(client, stripe_fake):
    stripe_fake.balance_txns, stripe_fake.payouts = november()
    assert client.post("/ingest").status_code == 200
    return client


def test_the_flow_for_a_month_adds_up(november_flow):
    flow = november_flow.get("/flow", params={"month": "2026-11"}).json()

    assert flow["currency"] == "usd"
    assert flow["charged"] == 9000  # ten $9 charges
    assert flow["fees"] == -2060  # ten 2.9% + 30c fees, plus the $15 dispute fee
    assert flow["refunds"] == -900  # Stripe keeps the fee it already took
    assert flow["disputes"] == -900
    assert flow["net"] == 5140
    assert flow["net"] == flow["charged"] + flow["fees"] + flow["refunds"] + flow["disputes"]
    assert flow["counts"] == {"charges": 10, "fees": 11, "refunds": 1, "disputes": 1, "payouts": 1}


def test_money_paid_out_and_money_still_in_the_balance_add_up_to_net(november_flow):
    flow = november_flow.get("/flow", params={"month": "2026-11"}).json()

    assert flow["paid_out"] == 5000
    assert flow["on_the_way"] == 140
    assert flow["paid_out"] + flow["on_the_way"] == flow["net"]
    assert flow["payouts"] == [{"id": "po_1", "amount": 5000, "arrival_date": 1796169600, "status": "paid"}]


def test_a_month_with_nothing_in_it_is_all_zeros(november_flow):
    flow = november_flow.get("/flow", params={"month": "2026-10"}).json()

    assert (flow["charged"], flow["fees"], flow["refunds"], flow["disputes"], flow["net"]) == (0, 0, 0, 0, 0)
    assert flow["payouts"] == [] and flow["on_the_way"] == 0


def test_before_anything_is_ingested_the_flow_is_empty_not_an_error(client):
    flow = client.get("/flow", params={"month": "2026-11"})

    assert flow.status_code == 200 and flow.json()["net"] == 0


def test_months_with_activity_come_newest_first(client, stripe_fake):
    stripe_fake.balance_txns = [charge(1, day=5), dataclasses.replace(charge(2), created=charge(2).created + 40 * 86400)]
    client.post("/ingest")

    assert client.get("/flow/months").json() == {"months": ["2026-12", "2026-11"]}


@pytest.mark.parametrize(
    "step, count, total",
    [("charges", 10, 9000), ("fees", 11, -2060), ("refunds", 1, -900), ("disputes", 1, -900), ("payouts", 1, 5000)],
)
def test_clicking_a_step_lists_the_transactions_behind_it_and_they_add_up(november_flow, step, count, total):
    body = november_flow.get("/flow/transactions", params={"month": "2026-11", "step": step}).json()

    assert body["step"] == step and len(body["rows"]) == count
    assert sum(row["amount"] for row in body["rows"]) == total == body["total"]
    first = body["rows"][0]
    assert {"txn_id", "amount", "created", "description", "type"} <= first.keys()


def test_a_payout_does_not_need_to_be_traced_to_the_charges_it_carried(november_flow):
    """Stripe cannot list the transactions of a manual payout, so a payout is the money leaving the balance."""
    row = november_flow.get("/flow/transactions", params={"month": "2026-11", "step": "payouts"}).json()["rows"][0]

    assert (row["txn_id"], row["amount"], row["source_id"]) == ("txn_po_1", 5000, "po_1")


def test_the_fee_step_shows_which_charge_each_fee_was_taken_from(november_flow):
    rows = november_flow.get("/flow/transactions", params={"month": "2026-11", "step": "fees"}).json()["rows"]

    assert {r["txn_id"] for r in rows} >= {"txn_charge_1", "txn_dispute_1"}
    assert {r["amount"] for r in rows if r["type"] == "charge"} == {-56}


def test_an_unknown_step_or_month_is_rejected(november_flow):
    assert november_flow.get("/flow/transactions", params={"month": "2026-11", "step": "tips"}).status_code == 422
    assert november_flow.get("/flow", params={"month": "November"}).status_code == 422


def test_ingesting_again_after_stripe_changes_updates_the_flow(client, stripe_fake):
    stripe_fake.balance_txns = [charge(1)]
    client.post("/ingest")
    assert client.get("/flow", params={"month": "2026-11"}).json()["charged"] == 900

    stripe_fake.balance_txns = [charge(1), charge(2)]
    client.post("/ingest")

    assert client.get("/flow", params={"month": "2026-11"}).json()["charged"] == 1800


def test_the_models_check_their_own_totals_and_fail_loudly_when_they_do_not_add_up(db_path, stripe_fake):
    txns, payouts = november()
    # A balance transaction whose net is not amount minus fee can never be right.
    txns[0] = dataclasses.replace(txns[0], net=1)
    stripe_fake.balance_txns, stripe_fake.payouts = txns, payouts
    from api.ingest import ingest

    con = connect(db_path)
    ingest(stripe_fake, con)
    con.close()

    with pytest.raises(ModelsFailed, match="net_is_amount_minus_fee"):
        build_models(db_path)


def test_the_api_reads_stripe_when_it_starts_so_a_wiped_host_rebuilds_itself(db_path, stripe_fake):
    from fastapi.testclient import TestClient

    from api.main import create_app
    from tests.conftest import WEBHOOK_SECRET

    stripe_fake.balance_txns, stripe_fake.payouts = november()
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://localhost:3000",
        run_executor=lambda job: job(), refresh_on_start=True,
    )
    try:
        assert TestClient(app).get("/flow", params={"month": "2026-11"}).json()["charged"] == 9000
    finally:
        app.state.con.close()


def test_a_stripe_outage_at_startup_does_not_stop_the_api(db_path, stripe_fake):
    from fastapi.testclient import TestClient

    from api.main import create_app
    from tests.conftest import WEBHOOK_SECRET

    def down():
        raise RuntimeError("Stripe is unreachable")

    stripe_fake.list_balance_transactions = down
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://localhost:3000",
        run_executor=lambda job: job(), refresh_on_start=True,
    )
    try:
        assert TestClient(app).get("/health").json() == {"ok": True}
    finally:
        app.state.con.close()
