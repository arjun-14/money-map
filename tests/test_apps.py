A = "mm_" + "a" * 22
B = "mm_" + "b" * 22


def create(client, session, name="TaskTide", month=1200, yearly=True):
    client.cookies.clear()
    client.cookies.set("mm_session", session)
    response = client.post("/apps", json={"name": name, "month": month, "yearly": yearly})
    client.cookies.clear()
    return response


def get_as(client, session, path):
    client.cookies.clear()
    if session:
        client.cookies.set("mm_session", session)
    response = client.get(path)
    client.cookies.clear()
    return response


def test_a_created_app_shows_its_own_name_and_prices_on_the_pricing_page(client):
    response = create(client, A, name="TaskTide", month=1200)

    assert response.status_code == 200
    plans = get_as(client, A, "/plans").json()
    assert plans["product"]["name"] == "TaskTide"
    assert {p["interval"]: p["amount"] for p in plans["plans"]} == {"month": 1200, "year": 12000}


def test_without_a_session_safeplate_is_still_the_app(client):
    create(client, A, name="TaskTide")

    plans = get_as(client, None, "/plans").json()

    assert plans["product"]["name"] == "SafePlate Pro"


def test_two_visitors_never_see_each_others_app(client):
    create(client, A, name="TaskTide", month=1200)
    create(client, B, name="Lumen", month=700, yearly=False)

    a, b = get_as(client, A, "/plans").json(), get_as(client, B, "/plans").json()

    assert a["product"]["name"] == "TaskTide"
    assert b["product"]["name"] == "Lumen"
    assert [p["interval"] for p in b["plans"]] == ["month"]


def test_a_visitor_who_has_not_created_an_app_gets_nothing_from_a_session_lookup(client):
    assert get_as(client, A, "/plans").status_code == 404


def test_a_malformed_session_is_refused(client):
    assert get_as(client, "not-a-session", "/plans").status_code == 400


def test_a_visitors_plans_remember_the_prices_the_app_began_with(client):
    create(client, A, name="TaskTide", month=1200)
    client.cookies.set("mm_session", A)
    client.post("/prices", json={"month": 1500, "year": 15000})
    client.cookies.clear()

    plans = get_as(client, A, "/plans").json()

    assert {p["interval"]: p["amount"] for p in plans["plans"]} == {"month": 1500, "year": 15000}
    assert plans["original"] == {"month": 1200, "year": 12000}


def test_safeplates_plans_have_no_original_because_its_seeded_prices_are_fixed(client):
    assert "original" not in get_as(client, None, "/plans").json()


def test_a_key_without_products_write_gets_a_clear_message_not_a_crash(client, stripe_fake):
    import stripe

    def refuse(*args, **kwargs):
        raise stripe.PermissionError("Permission denied", http_status=403)

    stripe_fake.create_app = refuse

    response = create(client, A, name="TaskTide")

    assert response.status_code == 502
    assert "Products (write)" in response.json()["detail"]
