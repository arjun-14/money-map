"""Where the money goes and Founder metrics read one year only: the latest one, once finished."""

from api.flow import ModelsFailed, build_models
from tests.flow_data import charge
from tests.test_apps import A
from tests.test_apps_scoping import as_visitor
from tests.test_first_customer import api  # noqa: F401 - `api` is a fixture
from tests.test_first_year import fail_once
from tests.test_first_year_api import latest, paid, start, year
from tests.test_year_lanes import joiner


def play(api, *added):
    body = year()
    body["lanes"] += [joiner(name) for name in added]
    assert start(api, body).status_code == 200
    assert latest(api).json()["status"] == "done", latest(api).json()["error"]


def two_years(api, stripe_fake):
    """Pay and play with Alpha, then pay again and play with Bravo."""
    paid(api, stripe_fake)
    play(api, "Alpha")
    stripe_fake.clock_time += 60
    paid(api, stripe_fake, n=2)
    play(api, "Bravo")


def customer_of(stripe_fake, name) -> str:
    return next(i for i, c in stripe_fake.run_customers.items() if c.name == name and i.startswith("cus_") and "first" not in i)


def one_charge_each(stripe_fake, **customers):
    """The fake's ledger is written by hand: one charge per named customer, as `txn_<name>`."""
    from dataclasses import replace

    stripe_fake.balance_txns = [replace(charge(n), txn_id=f"txn_{name}") for n, name in enumerate(customers, 1)]
    stripe_fake.txn_customers = {f"txn_{name}": customer for name, customer in customers.items()}


def ledger(api) -> set[str]:
    rows = as_visitor(api, A, "get", "/flow/transactions", params={"month": "2026-11", "step": "charges"}).json()["rows"]
    return {r["txn_id"] for r in rows}


def refresh(api):
    assert as_visitor(api, A, "post", "/ingest").status_code == 200


def test_after_two_years_the_ledger_shows_only_the_second(api, stripe_fake):
    two_years(api, stripe_fake)
    one_charge_each(
        stripe_fake, first_old="cus_first_1", alpha=customer_of(stripe_fake, "Alpha"),
        first_new="cus_first_2", bravo=customer_of(stripe_fake, "Bravo"),
    )

    refresh(api)

    assert ledger(api) == {"txn_first_new", "txn_bravo"}


def customers_read(api, session) -> list[str]:
    """Whose subscriptions were copied from Stripe for this visitor. No screen lists them by name."""
    rows = api.app.state.con.cursor().execute(
        "SELECT customer_name FROM raw_subscriptions WHERE session = ? ORDER BY customer_name", [session]
    ).fetchall()
    return [name for (name,) in rows]


PAGES = ("/flow/months", "/metrics")


def shown(api) -> dict:
    return {page: as_visitor(api, A, "get", page).json() for page in PAGES}


NOTHING = {
    "/flow/months": {"months": []},
    "/metrics": {"currency": "usd", "customers": 0, "months": []},
}


def test_before_a_year_is_played_every_page_is_empty(api, stripe_fake):
    paid(api, stripe_fake)
    one_charge_each(stripe_fake, first="cus_first_1")

    refresh(api)

    assert shown(api) == NOTHING


def test_a_year_that_stopped_part_way_is_not_shown_until_it_is_finished(api, stripe_fake):
    paid(api, stripe_fake)
    one_charge_each(stripe_fake, first="cus_first_1")
    fail_once(stripe_fake, "advance_run_clock", 5)
    assert start(api).status_code == 200
    assert latest(api).json()["status"] == "failed"
    refresh(api)

    assert shown(api) == NOTHING

    play(api)  # picked up where it stopped

    assert ledger(api) == {"txn_first"}
    assert as_visitor(api, A, "get", "/metrics").json()["customers"] == 1


def test_paying_again_empties_every_page_at_once(api, stripe_fake):
    paid(api, stripe_fake)
    play(api)
    assert shown(api) != NOTHING
    stripe_fake.clock_time += 60

    paid(api, stripe_fake, n=2)  # nothing reads Stripe again

    assert shown(api) == NOTHING
    assert ledger(api) == set()
    assert as_visitor(api, A, "get", "/flow", params={"month": "2026-12"}).json()["charged"] == 0


def test_a_failed_build_never_brings_the_older_year_back(api, stripe_fake, monkeypatch):
    paid(api, stripe_fake)
    play(api, "Alpha")
    stripe_fake.clock_time += 60
    paid(api, stripe_fake, n=2)

    def broken(path):
        raise ModelsFailed("a model failed")

    monkeypatch.setattr("api.main.build_models", broken)
    play(api, "Bravo")

    assert shown(api) == NOTHING


def test_after_two_years_metrics_show_only_the_second(api, stripe_fake):
    two_years(api, stripe_fake)

    metrics = as_visitor(api, A, "get", "/metrics").json()

    assert metrics["customers"] == 2
    assert sum(m["charged"] for m in metrics["months"]) == 12 * 900 + 7 * 900  # Bravo joins in period 5
    assert customers_read(api, A) == ["Bravo", "Priya"]


def test_a_year_reads_as_running_until_the_money_pages_can_show_it(api, stripe_fake, monkeypatch):
    """Copying Stripe takes a while on a small host. "Done" has to mean the other pages are ready."""
    seen = []

    def slow_build(path):
        seen.append((latest(api).json()["status"], shown(api)))
        build_models(path)

    paid(api, stripe_fake)
    monkeypatch.setattr("api.main.build_models", slow_build)

    play(api)  # ends "done"

    assert seen == [("running", NOTHING)]
    assert shown(api) != NOTHING
