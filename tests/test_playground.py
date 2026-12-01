import pytest

from tests.test_metrics import YEAR


@pytest.fixture
def played(client):
    assert client.post("/time-machine/runs", json=YEAR).status_code == 200
    assert client.post("/ingest").status_code == 200
    return client


def test_before_a_year_is_played_there_are_no_customers(client):
    assert client.get("/playground").json() == {"currency": "usd", "customers": []}


def test_each_customer_comes_with_what_they_really_paid(played):
    customers = {c["name"]: c for c in played.get("/playground").json()["customers"]}

    assert customers["Priya"] == {
        "name": "Priya", "interval": "month", "price": 900, "charges": 12, "charged": 10800, "fees": 672, "net": 10128,
    }
    assert customers["Marco"] == {
        "name": "Marco", "interval": "year", "price": 9000, "charges": 1, "charged": 9000, "fees": 291, "net": 8709,
    }


def test_a_customer_whose_card_gave_out_only_counts_the_payments_that_worked(played):
    lena = next(c for c in played.get("/playground").json()["customers"] if c["name"] == "Lena")

    # Dec to Apr paid; the May renewal was declined and Stripe cancelled her.
    assert (lena["charges"], lena["charged"], lena["fees"], lena["net"]) == (5, 4500, 280, 4220)


def test_the_customers_add_up_to_the_founder_metrics_year(played):
    customers = played.get("/playground").json()["customers"]
    months = played.get("/metrics").json()["months"]

    assert sum(c["charged"] for c in customers) == sum(m["charged"] for m in months)
    assert sum(c["net"] for c in customers) == sum(m["net"] for m in months)
