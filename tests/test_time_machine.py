from api.gateway import ClockInvoice, ClockCustomer, TimeMachine

JAN_1_2027 = 1798761600


def monthly_invoices(count: int) -> list[ClockInvoice]:
    return [
        ClockInvoice(
            invoice_id=f"in_ana_{i}",
            amount=900,
            currency="usd",
            status="paid",
            billed_at=JAN_1_2027 + i * 30 * 86400,
            attempt_count=1,
            next_attempt_at=None,
        )
        for i in range(count)
    ]


def test_time_machine_shows_sandbox_date_and_each_customers_invoices_in_cents(client, stripe_fake):
    stripe_fake.time_machine = TimeMachine(
        clock_time=JAN_1_2027,
        advancing=False,
        customers=[
            ClockCustomer(name="Ana", interval="month", invoices=monthly_invoices(1)),
        ],
    )

    response = client.get("/time-machine")

    assert response.status_code == 200
    body = response.json()
    assert body["clock_time"] == JAN_1_2027
    assert body["advancing"] is False
    assert body["customers"][0]["name"] == "Ana"
    assert body["customers"][0]["interval"] == "month"
    assert body["customers"][0]["invoices"] == [
        {
            "invoice_id": "in_ana_0",
            "amount": 900,
            "currency": "usd",
            "status": "paid",
            "billed_at": JAN_1_2027,
            "attempt_count": 1,
            "next_attempt_at": None,
        }
    ]


FEB_1_2027 = 1801440000
HOUR = 3600


def test_advance_moves_the_clock_to_one_hour_past_midnight_next_month(client, stripe_fake):
    # Stripe finalizes and charges a renewal invoice about an hour after it is created,
    # so landing exactly on midnight would leave every new invoice unpaid.
    stripe_fake.time_machine = TimeMachine(clock_time=JAN_1_2027, advancing=False, customers=[])

    response = client.post("/time-machine/advance")

    assert response.status_code == 200
    assert stripe_fake.advanced_to == [FEB_1_2027 + HOUR]


def test_advancing_again_does_not_drift_an_hour_further_each_month(client, stripe_fake):
    stripe_fake.time_machine = TimeMachine(clock_time=JAN_1_2027 + HOUR, advancing=False, customers=[])

    client.post("/time-machine/advance")

    assert stripe_fake.advanced_to == [FEB_1_2027 + HOUR]


def test_advance_is_refused_while_the_clock_is_still_advancing(client, stripe_fake):
    stripe_fake.time_machine = TimeMachine(clock_time=JAN_1_2027, advancing=True, customers=[])

    response = client.post("/time-machine/advance")

    assert response.status_code == 409
    assert stripe_fake.advanced_to == []


def test_time_machine_before_seeding_tells_you_to_run_make_seed(client, stripe_fake):
    stripe_fake.time_machine = None

    for response in (client.get("/time-machine"), client.post("/time-machine/advance")):
        assert response.status_code == 503
        assert "make seed" in response.json()["detail"]
