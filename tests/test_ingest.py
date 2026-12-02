import dataclasses

import pytest

from api.db import connect
from api.ingest import Year, ingest
from tests.conftest import VISITOR
from tests.flow_data import charge

YEAR = Year("run1", {"cus_first_1"}, [])


@pytest.fixture
def copy(db_path, stripe_fake):
    """Copy these balance transactions, all the visitor's own, and give back the database."""
    con = connect(db_path)

    def run(txns):
        stripe_fake.balance_txns = txns
        stripe_fake.txn_customers = {t.txn_id: "cus_first_1" for t in txns}
        ingest(stripe_fake, con, VISITOR, year=YEAR)
        return con

    yield run
    con.close()


def test_balance_transactions_are_copied_as_integer_minor_units(copy):
    con = copy([charge(1)])

    assert con.execute(
        "SELECT amount, fee, net, typeof(amount), typeof(fee), typeof(net), currency, session FROM raw_balance_transactions"
    ).fetchall() == [(900, 56, 844, "BIGINT", "BIGINT", "BIGINT", "usd", VISITOR)]


def test_running_it_twice_does_not_duplicate_anything(copy):
    copy([charge(1), charge(2)])
    con = copy([charge(1), charge(2)])

    assert con.execute("SELECT count(*) FROM raw_balance_transactions").fetchone() == (2,)


def test_a_row_that_changed_in_stripe_is_updated(copy):
    copy([charge(1)])
    con = copy([dataclasses.replace(charge(1), description="Edited in Stripe")])

    assert con.execute("SELECT description FROM raw_balance_transactions").fetchall() == [("Edited in Stripe",)]


def test_rows_gone_from_stripe_are_gone_here_too(copy):
    """Stripe is the source of truth: after the sandbox is reset, old rows must not linger."""
    copy([charge(1), charge(2)])
    con = copy([charge(1)])

    assert con.execute("SELECT txn_id FROM raw_balance_transactions").fetchall() == [("txn_charge_1",)]
