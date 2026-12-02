"""The upgrade demo's table was dropped in V6. Its rows name customers, so an old database must not keep them."""

import duckdb

from api.db import connect


def test_connecting_to_an_older_database_removes_the_upgrade_table(db_path):
    old = duckdb.connect(db_path)
    old.execute("CREATE TABLE upgrades (upgrade_id VARCHAR PRIMARY KEY, customer_id VARCHAR)")
    old.execute("INSERT INTO upgrades VALUES ('abc', 'cus_old')")
    old.close()

    con = connect(db_path)
    try:
        tables = {name for (name,) in con.execute("SELECT table_name FROM information_schema.tables").fetchall()}
    finally:
        con.close()

    assert "upgrades" not in tables
