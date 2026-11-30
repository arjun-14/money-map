import duckdb

SCHEMA = """
CREATE TABLE IF NOT EXISTS prices (
    price_id VARCHAR PRIMARY KEY,
    product_id VARCHAR NOT NULL,
    created_at TIMESTAMP DEFAULT current_timestamp
);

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
    return con
