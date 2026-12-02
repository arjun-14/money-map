"""The visitor's first customer lives on a test clock, made before Checkout and saved once they have paid."""

import pytest
import stripe
from fastapi.testclient import TestClient

from api.first_customer import FirstCustomer, FirstCustomerStore
from api.main import create_app
from tests.conftest import WEBHOOK_SECRET, completed_event, deliver
from tests.test_apps import A, B, create
from tests.test_apps_data import charge
from tests.test_apps_scoping import as_visitor, first_year, price_of


@pytest.fixture
def api(db_path, stripe_fake):
    """The app and the fake share one "now", so a test can move time."""
    app = create_app(
        stripe=stripe_fake, db_path=db_path, webhook_secret=WEBHOOK_SECRET, web_url="http://localhost:3000",
        run_executor=lambda job: job(), now=lambda: stripe_fake.clock_time,
    )
    yield TestClient(app)
    app.state.con.close()


def subscribe(api, session, interval="month"):
    return as_visitor(api, session, "post", "/checkout", json={"price_id": price_of(api, session, interval)})


def saved(api, session):
    """What V3's time machine will read."""
    return FirstCustomerStore(api.app.state.con).get(session)


def test_a_visitors_checkout_is_for_a_new_customer_on_a_clock_frozen_now(api, stripe_fake):
    create(api, A, name="TaskTide")

    assert subscribe(api, A).status_code == 200

    (clock,) = stripe_fake.first_clocks_of(A)
    assert clock.frozen_time == stripe_fake.clock_time
    assert stripe_fake.checkouts[-1]["customer"] == clock.customer_id


def test_the_paid_webhook_saves_the_clock_customer_subscription_and_anchor(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    clicked_at = stripe_fake.clock_time
    stripe_fake.clock_time += 90  # typing in a card takes a while
    stripe_fake.pay("cs_test_1")
    assert saved(api, A) is None  # nothing is saved until Stripe says it was paid

    deliver(api, completed_event("evt_1", "cs_test_1"))

    assert saved(api, A) == FirstCustomer(A, "cus_first_1", "clock_first_1", "sub_first_1", clicked_at)


def test_the_success_page_saves_the_same_when_no_webhook_arrived(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    stripe_fake.pay("cs_test_1")

    assert look_up(api, A).status_code == 200

    assert saved(api, A) == FirstCustomer(A, "cus_first_1", "clock_first_1", "sub_first_1", 1_800_000_000)


def look_up(api, session, session_id="cs_test_1"):
    return as_visitor(api, session, "get", f"/payments/by-session/{session_id}")


def test_someone_elses_payment_is_not_found_and_not_saved_by_asking(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    stripe_fake.pay("cs_test_1")

    asked = look_up(api, B)

    assert asked.status_code == 404
    assert saved(api, A) is None  # a stranger's look changes nothing
    assert look_up(api, A).status_code == 200
    assert look_up(api, B).status_code == 404  # still not theirs once it is saved


def test_looking_up_a_payment_needs_a_session(api):
    assert look_up(api, None).json()["detail"] == "Missing session."


def pay(api, stripe_fake, session_id, event_id, checkout=-1):
    stripe_fake.pay(session_id, checkout)
    deliver(api, completed_event(event_id, session_id))


def test_a_cancelled_checkout_keeps_the_paid_first_customer_and_their_clock(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")
    first = saved(api, A)

    stripe_fake.clock_time += 60
    subscribe(api, A)  # opened, then closed without paying

    assert saved(api, A) == first
    assert "clock_first_1" in stripe_fake.first_clocks


def test_paying_again_replaces_the_first_customer_and_deletes_the_old_clock(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")

    stripe_fake.clock_time += 60
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_2", "evt_2")

    assert saved(api, A) == FirstCustomer(A, "cus_first_2", "clock_first_2", "sub_first_2", 1_800_000_060)
    assert [c.clock_id for c in stripe_fake.first_clocks_of(A)] == ["clock_first_2"]


def test_a_replaced_customers_charge_leaves_the_money_pages(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")
    stripe_fake.clock_time += 60
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_2", "evt_2")
    stripe_fake.balance_txns = [charge(1), charge(2)]
    stripe_fake.txn_customers = {"txn_charge_1": "cus_first_1", "txn_charge_2": "cus_first_2"}

    assert as_visitor(api, A, "post", "/time-machine/runs", json=first_year()).status_code == 200  # plays, then ingests

    rows = as_visitor(api, A, "get", "/flow/transactions", params={"month": "2026-11", "step": "charges"}).json()["rows"]
    assert [r["txn_id"] for r in rows] == ["txn_charge_2"]


def test_a_late_or_repeated_event_for_an_older_payment_changes_nothing(api, stripe_fake):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    stripe_fake.pay("cs_test_1")  # paid, but its webhook is slow
    stripe_fake.clock_time += 60
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_2", "evt_2")
    newest = saved(api, A)

    deliver(api, completed_event("evt_1", "cs_test_1"))
    deliver(api, completed_event("evt_2", "cs_test_2"))

    assert saved(api, A) == newest
    assert [c.clock_id for c in stripe_fake.first_clocks_of(A)] == ["clock_first_2"]


def test_a_new_app_starts_without_a_first_customer(api, stripe_fake):
    create(api, A, name="First")
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")

    create(api, A, name="Second")

    assert saved(api, A) is None
    assert stripe_fake.first_clocks_of(A) == []


def test_an_expired_app_loses_its_first_customer(api, stripe_fake):
    create(api, A, name="Old")
    subscribe(api, A)
    pay(api, stripe_fake, "cs_test_1", "evt_1")
    stripe_fake.clock_time += 2 * 24 * 3600

    create(api, B, name="New")  # making an app clears out expired ones

    assert saved(api, A) is None
    assert stripe_fake.first_clocks_of(A) == []


def test_a_key_that_may_not_make_clocks_says_which_permissions_to_grant(api, stripe_fake):
    create(api, A, name="TaskTide")

    def refused(session, now):
        raise stripe.PermissionError("nope")

    stripe_fake.create_first_customer = refused

    response = subscribe(api, A)

    assert response.status_code == 502
    assert "Test clocks (write) and Customers (write)" in response.json()["detail"]


def test_the_21st_checkout_in_an_hour_is_refused_before_anything_is_made(api, stripe_fake):
    create(api, A, name="TaskTide")
    assert [subscribe(api, A).status_code for _ in range(20)] == [200] * 20

    refused = subscribe(api, A)

    assert refused.status_code == 429
    assert stripe_fake.first_clocks_made == 20
    stripe_fake.clock_time += 3601
    assert subscribe(api, A).status_code == 200


def test_a_stripe_hiccup_while_saving_is_made_good_by_the_next_visit(db_path, stripe_fake, api):
    create(api, A, name="TaskTide")
    subscribe(api, A)
    stripe_fake.pay("cs_test_1")
    working = stripe_fake.read_first_customer

    def down(customer_id):
        raise RuntimeError("Stripe is down")

    stripe_fake.read_first_customer = down
    with pytest.raises(RuntimeError):
        look_up(api, A)
    stripe_fake.read_first_customer = working

    assert look_up(api, A).status_code == 200

    assert saved(api, A) is not None
