"""Every request is a visitor's. Only the callers that cannot send a cookie get in without one."""

import pytest


def refused(client, method, path, **kwargs):
    response = getattr(client, method)(path, **kwargs)
    assert (response.status_code, response.json()["detail"]) == (400, "Missing session.")


@pytest.mark.parametrize("method, path, body", [
    ("get", "/plans", None),
    ("post", "/prices", {"month": 900, "year": 9000}),
    ("post", "/prices/restore", None),
    ("post", "/checkout", {"price_id": "price_month_900"}),
])
def test_the_pricing_routes_need_a_session(client, stripe_fake, method, path, body):
    refused(client, method, path, **({"json": body} if body else {}))
    assert stripe_fake.checkouts == []


@pytest.mark.parametrize("method, path, body", [
    ("get", "/time-machine/first-customer", None),
    ("post", "/time-machine/runs", {"lanes": [{"name": "Priya", "interval": "month"}]}),
    ("get", "/time-machine/runs/latest", None),
    ("get", "/time-machine/runs/abc12345", None),
])
def test_the_time_machine_needs_a_session(client, stripe_fake, method, path, body):
    refused(client, method, path, **({"json": body} if body else {}))
    assert stripe_fake.advances == [] and stripe_fake.run_customers == {}


@pytest.mark.parametrize("method, path", [
    ("post", "/ingest"),
    ("get", "/flow/months"),
    ("get", "/flow?month=2026-11"),
    ("get", "/flow/transactions?month=2026-11&step=charges"),
    ("get", "/metrics"),
    ("get", "/playground"),
    ("post", "/apps"),
])
def test_the_money_screens_and_new_apps_need_a_session(client, method, path):
    refused(client, method, path, **({"json": {"name": "TaskTide", "month": 900}} if path == "/apps" else {}))


def test_callers_that_cannot_send_a_cookie_get_in_without_one(client):
    assert client.get("/health").status_code == 200  # the host's health check
    assert client.post("/webhooks/stripe", content=b"{}").json()["detail"] == "Invalid webhook signature"  # signed
    assert client.post("/admin/cleanup").status_code == 401  # a bearer token
