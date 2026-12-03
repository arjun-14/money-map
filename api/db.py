import duckdb

from api.cleanup import MART_TABLES, RAW_TABLES

SCHEMA = """
CREATE TABLE IF NOT EXISTS stripe_events (
    event_id VARCHAR PRIMARY KEY,
    type VARCHAR NOT NULL,
    received_at TIMESTAMP DEFAULT current_timestamp
);

CREATE TABLE IF NOT EXISTS payments (
    session_id VARCHAR PRIMARY KEY,
    payment_intent_id VARCHAR,
    customer_name VARCHAR,
    customer_email VARCHAR,
    card_brand VARCHAR,
    card_last4 VARCHAR,
    currency VARCHAR NOT NULL,
    interval VARCHAR,
    gross BIGINT NOT NULL,
    fee BIGINT NOT NULL,
    net BIGINT NOT NULL,
    paid_at BIGINT,
    available_on BIGINT
);
"""


def connect(path: str) -> duckdb.DuckDBPyConnection:
    con = duckdb.connect(path)
    con.execute(SCHEMA)
    con.execute(RUN_SCHEMA)
    con.execute(VISITOR_SCHEMA)
    con.execute(RAW_SCHEMA)
    # The upgrade demo is gone. Its rows named customers, which cleanup no longer reaches.
    con.execute("DROP TABLE IF EXISTS upgrades")
    # Databases created before the interval column existed (local dev) keep working.
    con.execute("ALTER TABLE payments ADD COLUMN IF NOT EXISTS interval VARCHAR")
    # Whose rows these are: the visitor's session id.
    con.execute("ALTER TABLE runs ADD COLUMN IF NOT EXISTS session VARCHAR")
    # Set on a visitor's year: it continues that first customer, so paying again leaves it behind.
    con.execute("ALTER TABLE runs ADD COLUMN IF NOT EXISTS first_customer_id VARCHAR")
    con.execute("ALTER TABLE payments ADD COLUMN IF NOT EXISTS session VARCHAR")
    # The year an added customer was made for. The first customer is in every year of their app, so has none.
    con.execute("ALTER TABLE visitor_customers ADD COLUMN IF NOT EXISTS run_id VARCHAR")
    for column in ("customer_id", "subscription_id"):
        con.execute(f"ALTER TABLE payments ADD COLUMN IF NOT EXISTS {column} VARCHAR")
    # The raw copies carry whose they are.
    for table in RAW_TABLES:
        con.execute(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS session VARCHAR DEFAULT ''")
    _remove_what_no_visitor_owns(con)
    return con


def _remove_what_no_visitor_owns(con) -> None:
    """Older databases also held a built-in demo, whose rows name no session, tables for bank payouts and the
    pricing playground's mart. No screen reads any of them, and dbt's tests would still run over the rows."""
    for table in ("run_months", "run_lanes"):  # these know their run, not their visitor
        con.execute(f"DELETE FROM {table} WHERE run_id IN (SELECT run_id FROM runs WHERE coalesce(session, '') = '')")
    built = {
        name for (name,) in con.execute(
            "SELECT table_name FROM information_schema.columns WHERE column_name = 'session'"
        ).fetchall()
    }
    for table in ("payments", "runs", *RAW_TABLES, *(t for t in MART_TABLES if t in built)):
        con.execute(f"DELETE FROM {table} WHERE coalesce(session, '') = ''")
    con.execute("DROP VIEW IF EXISTS stg_payouts")
    for table in ("fct_flow_payouts", "fct_playground_customers", "raw_payouts"):
        con.execute(f"DROP TABLE IF EXISTS {table}")

RUN_SCHEMA = """
CREATE TABLE IF NOT EXISTS runs (
    run_id VARCHAR PRIMARY KEY,
    scenario_json VARCHAR NOT NULL,
    status VARCHAR NOT NULL,
    error VARCHAR,
    sandbox_time BIGINT,
    created_at TIMESTAMP DEFAULT current_timestamp
);

CREATE TABLE IF NOT EXISTS run_months (
    run_id VARCHAR NOT NULL,
    lane INTEGER NOT NULL,
    month INTEGER NOT NULL,
    status VARCHAR NOT NULL,
    amount BIGINT NOT NULL,
    fee BIGINT NOT NULL,
    net BIGINT NOT NULL,
    currency VARCHAR NOT NULL,
    attempts INTEGER NOT NULL,
    PRIMARY KEY (run_id, lane, month)
);

-- The customers added to a visitor's year, each on a clock of their own. No subscription until they join.
CREATE TABLE IF NOT EXISTS run_lanes (
    run_id VARCHAR NOT NULL,
    lane INTEGER NOT NULL,
    clock_id VARCHAR NOT NULL,
    customer_id VARCHAR NOT NULL,
    subscription_id VARCHAR NOT NULL,
    PRIMARY KEY (run_id, lane)
);
"""

# Stripe has one shared ledger, so a balance transaction cannot say which visitor it belongs to.
# Every customer made for a visitor is written down here, and each charge is claimed through its customer.
VISITOR_SCHEMA = """
CREATE TABLE IF NOT EXISTS visitor_customers (
    customer_id VARCHAR PRIMARY KEY,
    session VARCHAR NOT NULL
);

CREATE TABLE IF NOT EXISTS first_customers (
    session VARCHAR PRIMARY KEY,
    customer_id VARCHAR NOT NULL,
    clock_id VARCHAR NOT NULL,
    subscription_id VARCHAR NOT NULL,
    anchor BIGINT NOT NULL
);

-- Which year each visitor's rows in the raw tables and marts were built from.
CREATE TABLE IF NOT EXISTS copied_years (
    session VARCHAR PRIMARY KEY,
    run_id VARCHAR NOT NULL
);
"""

# Copies of Stripe's objects. dbt models read these; Stripe stays the source of truth.
RAW_SCHEMA = """
CREATE TABLE IF NOT EXISTS raw_balance_transactions (
    txn_id VARCHAR PRIMARY KEY,
    type VARCHAR NOT NULL,
    category VARCHAR NOT NULL,
    amount BIGINT NOT NULL,
    fee BIGINT NOT NULL,
    net BIGINT NOT NULL,
    currency VARCHAR NOT NULL,
    created BIGINT NOT NULL,
    available_on BIGINT,
    description VARCHAR,
    source_id VARCHAR
);

-- The latest time machine run's subscriptions and invoices, copied from Stripe (sandbox clock, integer cents).
CREATE TABLE IF NOT EXISTS raw_subscriptions (
    subscription_id VARCHAR PRIMARY KEY,
    customer_id VARCHAR NOT NULL,
    customer_name VARCHAR NOT NULL,
    status VARCHAR NOT NULL,
    interval VARCHAR NOT NULL,
    amount BIGINT NOT NULL,
    currency VARCHAR NOT NULL,
    started_at BIGINT NOT NULL,
    canceled_at BIGINT,
    clock_time BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS raw_invoices (
    invoice_id VARCHAR PRIMARY KEY,
    customer_id VARCHAR NOT NULL,
    status VARCHAR NOT NULL,
    total BIGINT NOT NULL,
    amount_paid BIGINT NOT NULL,
    currency VARCHAR NOT NULL,
    created BIGINT NOT NULL,
    attempt_count INTEGER NOT NULL,
    fee BIGINT NOT NULL,
    net BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS raw_invoice_lines (
    line_id VARCHAR PRIMARY KEY,
    invoice_id VARCHAR NOT NULL,
    amount BIGINT NOT NULL,
    currency VARCHAR NOT NULL
);
"""
