import dataclasses

import pytest

from api.db import connect
from api.flow import ModelsFailed, build_models
from api.ingest import ingest
from api.gateway import RunMetrics
from tests.conftest import stripe_fee

# Priya pays monthly; her card fails in March, then recovers. Marco pays yearly.
# Lena pays monthly; her card declines in May, so Stripe cancels her after its retries.
YEAR = {
    "lanes": [
        {"name": "Priya", "interval": "month", "events": [{"month": 3, "type": "recover"}]},
        {"name": "Marco", "interval": "year", "events": []},
        {"name": "Lena", "interval": "month", "events": [{"month": 5, "type": "fail"}]},
    ]
}


@pytest.fixture
def played(client):
    assert client.post("/time-machine/runs", json=YEAR).status_code == 200
    assert client.post("/ingest").status_code == 200
    months = client.get("/metrics").json()["months"]
    return client, {m["month"]: m for m in months}


def test_before_a_year_is_played_there_are_no_metrics(client):
    assert client.get("/metrics").json() == {"currency": "usd", "customers": 0, "months": []}


def test_after_ingesting_with_no_run_there_are_still_no_months(client):
    client.post("/ingest")

    assert client.get("/metrics").json()["months"] == []


def test_the_year_runs_from_december_2026_to_november_2027(played):
    _, months = played

    assert list(months) == [f"2026-{m:02d}" for m in (12,)] + [f"2027-{m:02d}" for m in range(1, 12)]


def test_a_yearly_plan_counts_as_a_twelfth_of_its_price_in_mrr(played):
    _, months = played

    first = months["2026-12"]
    assert first["new_mrr"] == 900 + 750 + 900  # $9 + $90 / 12 + $9
    assert first["mrr"] == 2550 and first["starting_mrr"] == 0
    assert (first["new_subscribers"], first["active_subscribers"], first["subscribers_at_start"]) == (3, 3, 0)


def test_a_cancelled_subscription_leaves_mrr_in_the_month_it_was_cancelled(played):
    _, months = played

    assert months["2027-04"]["mrr"] == 2550
    may = months["2027-05"]
    assert (may["starting_mrr"], may["cancelled_mrr"], may["mrr"]) == (2550, 900, 1650)
    assert (may["subscribers_at_start"], may["cancelled_subscribers"], may["active_subscribers"]) == (3, 1, 2)
    assert months["2027-11"]["mrr"] == 1650


def test_every_month_starting_mrr_plus_new_minus_cancelled_is_ending_mrr(played):
    _, months = played

    for m in months.values():
        assert m["starting_mrr"] + m["new_mrr"] - m["cancelled_mrr"] == m["mrr"]


def test_each_month_starts_where_the_last_one_ended(played):
    _, months = played
    ordered = list(months.values())

    for before, after in zip(ordered, ordered[1:]):
        assert after["starting_mrr"] == before["mrr"]
        assert after["subscribers_at_start"] == before["active_subscribers"]


def test_a_failed_payment_that_a_retry_paid_counts_as_recovered(played):
    _, months = played

    march = months["2027-03"]
    assert (march["failed_payments"], march["recovered_payments"]) == (1, 1)


def test_a_failed_payment_that_stripe_gave_up_on_is_failed_but_not_recovered(played):
    _, months = played

    may = months["2027-05"]
    assert (may["failed_payments"], may["recovered_payments"]) == (1, 0)
    assert months["2027-06"]["failed_payments"] == 0  # Lena is cancelled: nothing to charge


def test_months_without_trouble_have_no_failures(played):
    _, months = played

    for name in ("2026-12", "2027-01", "2027-02", "2027-04", "2027-07"):
        assert (months[name]["failed_payments"], months[name]["recovered_payments"]) == (0, 0)


def test_december_charged_what_three_signups_cost_and_net_is_after_stripes_fees(played):
    _, months = played

    december = months["2026-12"]
    fees = stripe_fee(900) + stripe_fee(9000) + stripe_fee(900)
    assert december["charged"] == 10800
    assert december["fees"] == fees
    assert december["net"] == 10800 - fees


def test_charged_fees_and_net_over_the_year_equal_the_time_machines_totals(played):
    client, months = played

    totals = client.get("/time-machine/runs/latest").json()["totals"]
    assert sum(m["charged"] for m in months.values()) == totals["charged"]
    assert sum(m["fees"] for m in months.values()) == totals["fees"]
    assert sum(m["net"] for m in months.values()) == totals["keep"]


def test_the_page_can_say_how_many_customers_the_numbers_cover(played):
    client, _ = played

    assert client.get("/metrics").json()["customers"] == 3


def test_money_is_integer_minor_units(played):
    client, _ = played

    for m in client.get("/metrics").json()["months"]:
        assert all(isinstance(v, int) for k, v in m.items() if k != "month")


def test_playing_again_replaces_the_numbers_instead_of_adding_to_them(played):
    client, before = played

    client.post("/time-machine/runs", json=YEAR)
    client.post("/ingest")

    assert {m["month"]: m for m in client.get("/metrics").json()["months"]} == before


@pytest.fixture
def ingested(db_path, stripe_fake):
    """A played year copied into DuckDB, not yet modelled. Tests tamper with the fake's read, then build."""
    from api.runs import RunStore
    from api.runs import play_year

    con = connect(db_path)
    play_year(stripe_fake, RunStore(con), "r1", YEAR)
    return con, db_path, stripe_fake


def test_two_live_subscriptions_for_one_customer_stop_the_build(ingested):
    con, db_path, stripe = ingested
    real = stripe.read_run_metrics()
    twin = dataclasses.replace(real.subscriptions[0], subscription_id="sub_twin")
    stripe.read_run_metrics = lambda run_id=None: RunMetrics([*real.subscriptions, twin], real.invoices, real.lines)
    ingest(stripe, con)
    con.close()

    with pytest.raises(ModelsFailed, match="one_active_subscription_per_customer"):
        build_models(db_path)


def test_an_invoice_whose_lines_do_not_add_up_stops_the_build(ingested):
    con, db_path, stripe = ingested
    real = stripe.read_run_metrics()
    short = dataclasses.replace(real.lines[0], amount=real.lines[0].amount - 1)
    stripe.read_run_metrics = lambda run_id=None: RunMetrics(real.subscriptions, real.invoices, [short, *real.lines[1:]])
    ingest(stripe, con)
    con.close()

    with pytest.raises(ModelsFailed, match="invoice_total_equals_line_total"):
        build_models(db_path)


def test_the_models_pass_their_own_tests_on_a_real_looking_year(ingested):
    con, db_path, stripe = ingested
    ingest(stripe, con)
    con.close()

    build_models(db_path)  # raises ModelsFailed if any dbt test fails
