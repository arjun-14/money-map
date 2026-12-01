"""The upgrade calls against genuine stripe-python objects, shaped like the sandbox's real responses
(captured in a probe on 2026-11-30: preview and invoice both 8159 for a change at noon on Dec 14)."""

from types import SimpleNamespace

from stripe import StripeObject

from api.gateway import StripeGateway, UpgradeSetup


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def line(description, amount, start, end, proration=True):
    return {
        "description": description, "amount": amount, "period": {"start": start, "end": end},
        "parent": {"type": "subscription_item_details", "subscription_item_details": {"proration": proration}},
    }


LINES = {"data": [
    line("Unused time on SafePlate Pro after 14 Dec 2026", -508, 1797249600, 1798761600),
    line("Remaining time on SafePlate Pro after 14 Dec 2026", 8667, 1797249600, 1827619200),
]}
SETUP = UpgradeSetup("Priya", "clock_1", "cus_1", "sub_1", "si_1")
AT = 1797249600


def gateway(calls):
    products = obj({"data": [{"id": "prod_1", "name": "SafePlate Pro", "metadata": {"app": "safeplate"}}]})
    prices = obj({"data": [
        {"id": "price_m", "unit_amount": 900, "currency": "usd", "recurring": {"interval": "month"}},
        {"id": "price_y", "unit_amount": 9000, "currency": "usd", "recurring": {"interval": "year"}},
    ]})

    def record(name, result):
        def call(*args, params=None):
            calls.append((name, args, params))
            return result
        return call

    invoice = obj({"id": "in_2", "status": "paid", "amount_paid": 8159, "total": 8159, "currency": "usd", "lines": LINES})
    client = SimpleNamespace(v1=SimpleNamespace(
        products=SimpleNamespace(list=record("products", products)),
        prices=SimpleNamespace(list=record("prices", prices)),
        invoices=SimpleNamespace(
            create_preview=record("preview", obj({"total": 8159, "currency": "usd", "lines": LINES})),
            retrieve=record("invoice", invoice),
        ),
        subscriptions=SimpleNamespace(update=record("update", obj({"id": "sub_1", "latest_invoice": "in_2"}))),
        invoice_payments=SimpleNamespace(
            list=lambda params=None: obj({"data": [{"payment": {"payment_intent": "pi_1"}}]})
        ),
        payment_intents=SimpleNamespace(
            retrieve=lambda intent_id, params=None: obj({"latest_charge": {"balance_transaction": {"fee": 262, "net": 7897}}})
        ),
    ))
    return StripeGateway(client=client)


def test_preview_reads_lines_and_the_proration_flag_from_the_line_parent():
    calls = []
    preview = gateway(calls).preview_upgrade(SETUP, AT)
    assert preview.total == 8159 and preview.currency == "usd"
    assert [(l.amount, l.proration) for l in preview.lines] == [(-508, True), (8667, True)]
    assert preview.lines[0].period_end == 1798761600


def test_preview_and_update_send_the_same_swap_and_proration_date():
    calls = []
    g = gateway(calls)
    g.preview_upgrade(SETUP, AT)
    g.apply_upgrade(SETUP, AT)
    preview_params = next(p for n, _, p in calls if n == "preview")
    update_params = next(p for n, _, p in calls if n == "update")
    assert preview_params["subscription_details"] == {
        "items": [{"id": "si_1", "price": "price_y"}], "proration_behavior": "always_invoice", "proration_date": AT,
    }
    assert {k: update_params[k] for k in ("items", "proration_behavior", "proration_date")} == preview_params["subscription_details"]
    assert "billing_cycle_anchor" not in update_params  # Stripe rejects it on a preview, and the two must agree


def test_apply_returns_the_real_invoice_with_fee_and_net_from_the_balance_transaction():
    invoice = gateway([]).apply_upgrade(SETUP, AT)
    assert (invoice.invoice_id, invoice.total, invoice.status) == ("in_2", 8159, "paid")
    assert (invoice.fee, invoice.net) == (262, 7897)
