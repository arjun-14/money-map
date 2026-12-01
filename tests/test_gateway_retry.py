"""The gateway calls that make a declined renewal recover: read Stripe's retry time, then swap in a good card."""

from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from api.gateway import StripeGateway


def gateway_with(open_invoices: list) -> tuple[StripeGateway, MagicMock]:
    client = MagicMock()
    client.v1.invoices.list.return_value = SimpleNamespace(data=open_invoices)
    return StripeGateway(client=client), client


def test_the_retry_time_is_the_one_stripe_scheduled_on_the_open_invoice():
    gateway, client = gateway_with([SimpleNamespace(next_payment_attempt=1798922224)])

    assert gateway.next_retry_at("cus_1") == 1798922224
    client.v1.invoices.list.assert_called_once_with(params={"customer": "cus_1", "status": "open", "limit": 1})


@pytest.mark.parametrize("invoices", [[], [SimpleNamespace(next_payment_attempt=None)]], ids=["no open invoice", "no retry"])
def test_no_scheduled_retry_is_an_error_not_a_guess(invoices):
    gateway, _ = gateway_with(invoices)

    with pytest.raises(RuntimeError, match="no retry scheduled"):
        gateway.next_retry_at("cus_1")


def test_a_good_card_is_attached_and_becomes_the_default():
    gateway, client = gateway_with([])
    client.v1.payment_methods.attach.return_value = SimpleNamespace(id="pm_new")

    gateway.apply_good_card("cus_1")

    client.v1.payment_methods.attach.assert_called_once_with("pm_card_visa", params={"customer": "cus_1"})
    client.v1.customers.update.assert_called_once_with(
        "cus_1", params={"invoice_settings": {"default_payment_method": "pm_new"}}
    )
