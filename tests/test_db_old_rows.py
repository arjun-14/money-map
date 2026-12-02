"""An older database also held rows no visitor owns, and tables for payouts. Neither may linger."""

import duckdb

from api.db import connect

MINE = "mm_" + "a" * 22

# The tables whose rows say whose they are. An older database saved NULL or '' where nobody's did.
OWNED = {
    "payments": "(session_id VARCHAR PRIMARY KEY, payment_intent_id VARCHAR, customer_name VARCHAR, "
                "customer_email VARCHAR, card_brand VARCHAR, card_last4 VARCHAR, currency VARCHAR, interval VARCHAR, "
                "gross BIGINT, fee BIGINT, net BIGINT, paid_at BIGINT, available_on BIGINT, session VARCHAR)",
    "runs": "(run_id VARCHAR PRIMARY KEY, scenario_json VARCHAR, status VARCHAR, error VARCHAR, sandbox_time BIGINT, "
            "created_at TIMESTAMP, session VARCHAR)",
    "raw_balance_transactions": "(txn_id VARCHAR PRIMARY KEY, type VARCHAR, category VARCHAR, amount BIGINT, fee BIGINT, "
                                "net BIGINT, currency VARCHAR, created BIGINT, available_on BIGINT, description VARCHAR, "
                                "source_id VARCHAR, session VARCHAR)",
    "raw_subscriptions": "(subscription_id VARCHAR PRIMARY KEY, customer_id VARCHAR, customer_name VARCHAR, status VARCHAR, "
                         "interval VARCHAR, amount BIGINT, currency VARCHAR, started_at BIGINT, canceled_at BIGINT, "
                         "clock_time BIGINT, session VARCHAR)",
    "raw_invoices": "(invoice_id VARCHAR PRIMARY KEY, customer_id VARCHAR, status VARCHAR, total BIGINT, "
                    "amount_paid BIGINT, currency VARCHAR, created BIGINT, attempt_count INTEGER, fee BIGINT, net BIGINT, "
                    "session VARCHAR)",
    "raw_invoice_lines": "(line_id VARCHAR PRIMARY KEY, invoice_id VARCHAR, amount BIGINT, currency VARCHAR, session VARCHAR)",
    "fct_period_flow": "(month VARCHAR, session VARCHAR)",
    "fct_metrics_monthly": "(month VARCHAR, session VARCHAR)",
}


def older_database(db_path):
    old = duckdb.connect(db_path)
    for table, columns in OWNED.items():
        old.execute(f"CREATE TABLE {table} {columns}")
        key = old.execute(f"SELECT column_name FROM information_schema.columns WHERE table_name = '{table}' "
                          "ORDER BY ordinal_position LIMIT 1").fetchone()[0]
        for value, session in (("nobody", None), ("blank", ""), ("mine", MINE)):
            old.execute(f"INSERT INTO {table} ({key}, session) VALUES (?, ?)", [value, session])
    old.execute("CREATE TABLE run_months (run_id VARCHAR, lane INTEGER)")
    old.execute("INSERT INTO run_months VALUES ('nobody', 0), ('mine', 0)")
    old.execute("CREATE TABLE raw_payouts (payout_id VARCHAR PRIMARY KEY, session VARCHAR)")
    old.execute("CREATE VIEW stg_payouts AS SELECT * FROM raw_payouts")
    old.execute("CREATE TABLE fct_flow_payouts (payout_id VARCHAR, session VARCHAR)")
    old.close()


def test_connecting_to_an_older_database_keeps_only_visitors_rows(db_path):
    older_database(db_path)

    con = connect(db_path)
    try:
        for table in OWNED:
            assert con.execute(f"SELECT session FROM {table}").fetchall() == [(MINE,)], table
        assert con.execute("SELECT run_id FROM run_months").fetchall() == [("mine",)]
        tables = {name for (name,) in con.execute("SELECT table_name FROM information_schema.tables").fetchall()}
    finally:
        con.close()

    assert not tables & {"raw_payouts", "stg_payouts", "fct_flow_payouts"}


def test_a_new_database_connects_with_nothing_to_remove(db_path):
    connect(db_path).close()
    connect(db_path).close()
