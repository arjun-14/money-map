"""Seed data for "Where the money goes": plain charges, one refund, one dispute and one payout.

Safe to re-run: every object carries a fixed seed name in its metadata and is looked up before it is made.
Needs a restricted key with PaymentIntents (write), Refunds (write) and Payouts (write).
"""

CHARGE_CENTS = 900
PAYOUT_CENTS = 2000
PLAIN_CHARGES = [f"charge-{n}" for n in range(1, 6)]
# pm_card_bypassPending is Stripe's 4000 0000 0000 0077: the money is available at once, so a payout can follow.
# pm_card_createDispute is 4000 0000 0000 0259: the charge succeeds, then the customer disputes it.
GOOD_CARD, DISPUTE_CARD = "pm_card_bypassPending", "pm_card_createDispute"


def _find_or_create_charge(client, name: str, payment_method: str) -> str:
    # search() can lag by a minute, so the idempotency key also guards a quick second run.
    found = client.v1.payment_intents.search(params={"query": f"metadata['seed']:'{name}'"})
    if found.data:
        return found.data[0].id
    intent = client.v1.payment_intents.create(
        params={
            "amount": CHARGE_CENTS,
            "currency": "usd",
            "payment_method": payment_method,
            "confirm": True,
            "automatic_payment_methods": {"enabled": True, "allow_redirects": "never"},
            "description": f"SafePlate Pro (seed: {name})",
            "metadata": {"seed": name, "app": "safeplate"},
        },
        options={"idempotency_key": f"money-map-seed-{name}"},
    )
    print(f"charge  {intent.id}  ({name})")
    return intent.id


def _refund_once(client, payment_intent_id: str) -> None:
    refunds = client.v1.refunds.list(params={"payment_intent": payment_intent_id, "limit": 1})
    if refunds.data:
        return
    client.v1.refunds.create(
        params={"payment_intent": payment_intent_id, "metadata": {"seed": "refund"}},
        options={"idempotency_key": f"money-map-seed-refund-{payment_intent_id}"},
    )
    print(f"refund  full refund of {payment_intent_id}")


def _payout_once(client) -> None:
    from stripe import InvalidRequestError

    for payout in client.v1.payouts.list(params={"limit": 100}).data:
        if (payout.metadata.to_dict() if payout.metadata else {}).get("seed") == "payout-1":
            return
    try:
        client.v1.payouts.create(
            params={"amount": PAYOUT_CENTS, "currency": "usd", "metadata": {"seed": "payout-1"}},
            options={"idempotency_key": "money-map-seed-payout-1"},
        )
        print(f"payout  ${PAYOUT_CENTS / 100:.2f} to the bank")
    except InvalidRequestError as e:
        # A sandbox starts with no bank account. Add a test one in the Dashboard (see docs/deploy.md).
        print(f"payout  skipped: {e.user_message or e}")


def seed_flow(client) -> None:
    for name in PLAIN_CHARGES:
        _find_or_create_charge(client, name, GOOD_CARD)
    _refund_once(client, _find_or_create_charge(client, "refunded", GOOD_CARD))
    _find_or_create_charge(client, "disputed", DISPUTE_CARD)
    _payout_once(client)
