import dataclasses

from api.db import connect
from api.ingest import ingest
from tests.flow_data import charge, november, refund


def rows(db_path, sql):
    con = connect(db_path)
    try:
        return con.execute(sql).fetchall()
    finally:
        con.close()


def test_balance_transactions_and_payouts_are_copied_as_integer_minor_units(db_path, stripe_fake):
    stripe_fake.balance_txns, stripe_fake.payouts = november()
    con = connect(db_path)

    ingest(stripe_fake, con)

    amounts = dict(con.execute("SELECT txn_id, amount FROM raw_balance_transactions").fetchall())
    assert amounts["txn_charge_1"] == 900 and amounts["txn_refund_1"] == -900
    assert con.execute("SELECT typeof(amount), typeof(fee), typeof(net), currency FROM raw_balance_transactions LIMIT 1").fetchone() == (
        "BIGINT", "BIGINT", "BIGINT", "usd",
    )
    assert con.execute("SELECT payout_id FROM raw_balance_transactions WHERE txn_id = 'txn_charge_1'").fetchone() == ("po_1",)
    assert con.execute("SELECT amount, arrival_date, status FROM raw_payouts").fetchall() == [(5008, 1796169600, "paid")]


def test_running_it_twice_does_not_duplicate_anything(db_path, stripe_fake):
    stripe_fake.balance_txns, stripe_fake.payouts = november()
    con = connect(db_path)

    ingest(stripe_fake, con)
    ingest(stripe_fake, con)

    assert con.execute("SELECT count(*) FROM raw_balance_transactions").fetchone() == (13,)
    assert con.execute("SELECT count(*) FROM raw_payouts").fetchone() == (1,)


def test_a_row_that_changed_in_stripe_is_updated(db_path, stripe_fake):
    """A charge first has no payout; once Stripe bundles it into one, the next ingest records that."""
    stripe_fake.balance_txns = [charge(1)]
    con = connect(db_path)
    ingest(stripe_fake, con)

    stripe_fake.balance_txns = [dataclasses.replace(charge(1), payout_id="po_9")]
    ingest(stripe_fake, con)

    assert con.execute("SELECT payout_id FROM raw_balance_transactions").fetchall() == [("po_9",)]


def test_rows_gone_from_stripe_are_gone_here_too(db_path, stripe_fake):
    """Stripe is the source of truth: after the sandbox is reset, old rows must not linger."""
    stripe_fake.balance_txns = [charge(1), refund()]
    con = connect(db_path)
    ingest(stripe_fake, con)

    stripe_fake.balance_txns = [charge(1)]
    ingest(stripe_fake, con)

    assert con.execute("SELECT txn_id FROM raw_balance_transactions").fetchall() == [("txn_charge_1",)]
