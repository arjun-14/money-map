"""The playground's mart was dropped in V7b. Its rows name customers, and dbt never drops a model that is gone."""

import duckdb

from api.db import connect


def test_connecting_to_an_older_database_removes_the_playground_table(db_path):
    old = duckdb.connect(db_path)
    old.execute("CREATE TABLE fct_playground_customers (session VARCHAR, name VARCHAR)")
    old.execute("INSERT INTO fct_playground_customers VALUES ('mm_someone', 'Priya')")
    old.close()

    con = connect(db_path)
    try:
        tables = {name for (name,) in con.execute("SELECT table_name FROM information_schema.tables").fetchall()}
    finally:
        con.close()

    assert "fct_playground_customers" not in tables
