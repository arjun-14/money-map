"""The flow seed makes the same refund, dispute and charges every time, and never doubles up."""

from types import SimpleNamespace

from scripts.seed_flow import seed_flow


class FakeSeedClient:
    """Remembers what was created, like Stripe would. search() finds earlier PaymentIntents by seed name."""

    def __init__(self):
        self.intents: dict[str, dict] = {}
        self.refunds: list[str] = []
        self.payouts: list[dict] = []
        self.created = 0
        self.v1 = SimpleNamespace(
            payment_intents=SimpleNamespace(search=self._search, create=self._create),
            refunds=SimpleNamespace(create=self._refund, list=lambda params=None: SimpleNamespace(
                data=[SimpleNamespace(payment_intent=pi) for pi in self.refunds])),
            payouts=SimpleNamespace(list=lambda params=None: SimpleNamespace(data=[
                SimpleNamespace(id=p["id"], metadata=SimpleNamespace(to_dict=lambda p=p: p["metadata"])) for p in self.payouts]),
                create=self._payout),
        )

    def _search(self, params):
        name = params["query"].split("'")[3]
        return SimpleNamespace(data=[SimpleNamespace(id=self.intents[name]["id"])] if name in self.intents else [])

    def _create(self, params, options=None):
        self.created += 1
        name = params["metadata"]["seed"]
        self.intents[name] = {"id": f"pi_{name}", "payment_method": params["payment_method"]}
        return SimpleNamespace(id=f"pi_{name}")

    def _refund(self, params, options=None):
        self.refunds.append(params["payment_intent"])

    def _payout(self, params, options=None):
        self.payouts.append({"id": "po_1", "amount": params["amount"], "metadata": params["metadata"]})


def test_the_seed_makes_charges_a_refunded_charge_a_disputed_charge_and_one_payout():
    client = FakeSeedClient()

    seed_flow(client)

    assert len(client.intents) == 7  # 5 plain charges, 1 that gets refunded, 1 that gets disputed
    assert client.intents["disputed"]["payment_method"] == "pm_card_createDispute"
    assert {i["payment_method"] for n, i in client.intents.items() if n != "disputed"} == {"pm_card_bypassPending"}
    assert client.refunds == ["pi_refunded"]
    assert [p["amount"] for p in client.payouts] == [2000]


def test_running_the_seed_again_changes_nothing():
    client = FakeSeedClient()
    seed_flow(client)

    seed_flow(client)

    assert client.created == 7 and client.refunds == ["pi_refunded"] and len(client.payouts) == 1
