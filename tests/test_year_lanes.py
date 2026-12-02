"""A year with more than one customer: each added one has a test clock and starts paying when they join."""

import pytest
from pydantic import ValidationError

from api.runs import Scenario
from tests.conftest import HELD_FOR
from tests.test_first_year import DEC_14, at, fail_once, first_payer, play


def joiner(name="Marco", interval="month", join=5, events=()) -> dict:
    return {"name": name, "interval": interval, "join_period": join, "events": list(events)}


def add(scenario, store, *lanes):
    """Add customers to the year before it is played."""
    scenario["lanes"] += lanes
    store.con.execute("DELETE FROM runs")
    store.create("run1", scenario, "mm_" + "a" * 22, "cus_first_1")


def statuses(run, lane) -> list[str]:
    return [m["status"] for m in run["lanes"][lane]["months"]]


def billed(stripe_fake, name) -> list[int]:
    (customer,) = [c for c in stripe_fake.run_customers.values() if c.name == name]
    return [i.billed_at for i in customer.invoices]


def test_a_customer_who_joins_in_period_5_is_first_billed_that_day_and_never_before(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=5))

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert statuses(run, 1) == ["not_joined"] * 5 + ["paid"] * 7
    assert billed(stripe_fake, "Marco") == [at(2027, m, 14, 15, 32) for m in range(5, 12)]
    assert run["lanes"][1]["join_period"] == 5
    # Worked by hand: 12 x $9 for the first customer and 7 x $9 for Marco.
    assert run["totals"]["charged"] == 19 * 900


def test_a_yearly_customer_pays_once_on_the_day_they_join(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner("Lena", "year", join=3))

    run = play(stripe_fake, store, scenario, first)

    assert statuses(run, 1) == ["not_joined"] * 3 + ["paid"] + ["covered"] * 8
    assert billed(stripe_fake, "Lena") == [at(2027, 3, 14, 15, 32)]


def test_a_customer_who_leaves_in_period_8_pays_that_period_and_nothing_after(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=2, events=[{"month": 8, "type": "leave"}]))

    run = play(stripe_fake, store, scenario, first)

    assert statuses(run, 1) == ["not_joined"] * 2 + ["paid"] * 7 + ["cancelled"] * 3
    assert billed(stripe_fake, "Marco")[-1] == at(2027, 8, 14, 15, 32)
    assert statuses(run, 0) == ["paid"] * 12  # nobody else leaves


def test_an_added_customers_card_can_fail_and_recover_without_touching_the_others(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner("Ana", join=1, events=[{"month": 4, "type": "recover"}]),
        joiner("Ben", join=1, events=[{"month": 6, "type": "fail"}]))

    run = play(stripe_fake, store, scenario, first)

    assert [m["attempts"] for m in run["lanes"][1]["months"]] == [0] + [1] * 3 + [2] + [1] * 7
    assert statuses(run, 2) == ["not_joined"] + ["paid"] * 5 + ["failed"] + ["cancelled"] * 5
    assert statuses(run, 0) == ["paid"] * 12


def test_every_added_customer_is_made_at_the_checkout_time_and_remembered_as_the_visitors(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner("Ana", join=11), joiner("Ben", join=11))
    made = []
    real = stripe_fake.create_lane_customer
    stripe_fake.create_lane_customer = lambda *args: (made.append(args), real(*args))[1]

    play(stripe_fake, store, scenario, first)

    assert made == [("run1", "Ana", first.session, DEC_14), ("run1", "Ben", first.session, DEC_14)]
    rows = store.con.execute("SELECT customer_id FROM visitor_customers WHERE session = ?", [first.session]).fetchall()
    assert {r[0] for r in rows} >= {c.key and f"cus_{c.key}" for c in stripe_fake.run_customers.values() if c.name != "Priya"}


@pytest.mark.parametrize("method, on_call", [
    ("create_lane_customer", 2),  # one of the two exists
    ("subscribe_lane", 1),  # a clock stands at the joining day with nobody subscribed
    ("advance_run_clock", 9),  # part way through a period
    ("read_run_lane", 15),  # the clocks moved, the period was never saved
])
def test_a_year_of_several_customers_that_stopped_is_resumed_without_charging_anyone_twice(
    stripe_fake, db_path, method, on_call
):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner("Ana", join=2), joiner("Ben", join=5))
    fail_once(stripe_fake, method, on_call)
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert statuses(run, 1) == ["not_joined"] * 2 + ["paid"] * 10
    assert statuses(run, 2) == ["not_joined"] * 5 + ["paid"] * 7
    assert len(billed(stripe_fake, "Ana")) == 10 and len(billed(stripe_fake, "Ben")) == 7
    assert len(stripe_fake.run_customers) == 3  # no second customer was made for anyone


def test_a_subscription_stripe_made_just_before_the_year_stopped_is_found_not_made_again(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=3))
    real = stripe_fake.subscribe_lane

    def lost_answer(*args):
        real(*args)
        stripe_fake.subscribe_lane = real  # the fake refuses a second subscription for anyone
        raise RuntimeError("the connection dropped")

    stripe_fake.subscribe_lane = lost_answer
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert statuses(run, 1) == ["not_joined"] * 3 + ["paid"] * 9


# What a year may hold.

@pytest.mark.parametrize("lanes, why", [
    ([joiner(join=5, events=[{"month": 5, "type": "leave"}])], "after they join"),
    ([joiner(join=5, events=[{"month": 3, "type": "fail"}])], "after they join"),
    ([joiner(join=1, events=[{"month": 4, "type": "leave"}, {"month": 6, "type": "fail"}])], "after they leave"),
    ([joiner(interval="year", events=[{"month": 7, "type": "fail"}])], "card cannot fail"),
    ([joiner(join=12)], "less than 12"),
    ([joiner(f"c{i}") for i in range(11)], "at most 10"),
])
def test_a_year_stripe_could_not_play_is_refused(lanes, why):
    with pytest.raises(ValidationError, match=why):
        Scenario.model_validate({"lanes": lanes})


def test_ten_customers_fit_in_a_year():
    assert len(Scenario.model_validate({"lanes": [joiner(f"c{i}") for i in range(10)]}).lanes) == 10


# Stripe can hold a renewal as a draft for 72 hours, when a webhook never acknowledges `invoice.created`.

def hold_renewals(stripe_fake, first, seconds=HELD_FOR):
    """Every customer's renewals wait as drafts from now on, the ones added later too."""
    stripe_fake.run_customers[first.customer_id].held_for = seconds
    real = stripe_fake.create_lane_customer

    def create(*args):
        clock_id, customer_id = real(*args)
        stripe_fake.run_customers[customer_id].held_for = seconds
        return clock_id, customer_id

    stripe_fake.create_lane_customer = create


def test_a_renewal_stripe_holds_back_is_waited_out_so_no_period_is_saved_uncharged(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=3))
    hold_renewals(stripe_fake, first)

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert statuses(run, 0) == ["paid"] * 12
    assert statuses(run, 1) == ["not_joined"] * 3 + ["paid"] * 9
    assert billed(stripe_fake, "Marco") == [at(2027, m, 14, 15, 32) for m in range(3, 12)]  # still on their day
    assert run["totals"]["charged"] == (12 + 9) * 900


def test_someone_leaving_on_a_held_renewal_is_charged_for_it_before_they_are_cancelled(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=3, events=[{"month": 7, "type": "leave"}]))
    hold_renewals(stripe_fake, first)

    run = play(stripe_fake, store, scenario, first)

    assert statuses(run, 1) == ["not_joined"] * 3 + ["paid"] * 5 + ["cancelled"] * 4


def test_a_held_renewal_still_declines_and_recovers_as_asked(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner("Ana", join=1, events=[{"month": 4, "type": "recover"}]),
        joiner("Ben", join=1, events=[{"month": 6, "type": "fail"}]))
    hold_renewals(stripe_fake, first)

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert [m["attempts"] for m in run["lanes"][1]["months"]] == [0] + [1] * 3 + [2] + [1] * 7
    assert statuses(run, 1) == ["not_joined"] + ["paid"] * 11
    assert statuses(run, 2) == ["not_joined"] + ["paid"] * 5 + ["failed"] + ["cancelled"] * 5


def test_a_renewal_that_is_never_charged_stops_the_year_instead_of_passing_as_done(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=3, events=[{"month": 4, "type": "leave"}]))
    hold_renewals(stripe_fake, first, seconds=30 * 86400)
    stripe_fake.run_customers[first.customer_id].held_for = None  # only Marco's

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "failed"
    assert "not charged Marco's renewal" in run["error"]
    assert len(run["lanes"][1]["months"]) == 4  # the unpaid period is not saved
    marco = next(c for c in stripe_fake.run_customers.values() if c.name == "Marco")
    assert marco.status == "active"  # leaving now would strand the draft for good


# Joining in period 0: there from the first day, beside the customer who paid at checkout.

def test_a_customer_can_join_on_the_checkout_day_itself(stripe_fake, db_path):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=0))

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert statuses(run, 1) == ["paid"] * 12
    assert billed(stripe_fake, "Marco") == [DEC_14] + [at(2027, m, 14, 15, 32) for m in range(1, 12)]
    assert run["totals"]["charged"] == 24 * 900


@pytest.mark.parametrize("method", ["subscribe_lane", "read_run_lane"])
def test_a_year_that_stopped_before_its_first_period_was_saved_charges_a_first_day_joiner_once(
    stripe_fake, db_path, method
):
    first, store, scenario = first_payer(stripe_fake, db_path)
    add(scenario, store, joiner(join=0))
    fail_once(stripe_fake, method, 1)
    assert play(stripe_fake, store, scenario, first)["status"] == "failed"

    run = play(stripe_fake, store, scenario, first)

    assert run["status"] == "done", run["error"]
    assert len(billed(stripe_fake, "Marco")) == 12
