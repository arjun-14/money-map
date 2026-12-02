"""StripeGateway.set_prices: Stripe cannot edit a Price, so a new amount means a new Price, and the old one is archived."""

from types import SimpleNamespace

from stripe import StripeObject

from api.gateway import StripeGateway

SESSION = "mm_" + "a" * 22


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def price(price_id, interval, amount, active=True):
    return obj({
        "id": price_id, "object": "price", "active": active, "unit_amount": amount, "currency": "usd",
        "recurring": {"interval": interval}, "product": "prod_mine",
    })


class StubClient:
    """Keeps prices in a list, like Stripe does, and records every write in order."""

    def __init__(self, prices):
        self.prices = list(prices)
        self.calls: list[tuple] = []
        product = obj({"id": "prod_mine", "name": "TaskTide", "description": None, "metadata": {"session": SESSION}})
        self.v1 = SimpleNamespace(
            products=SimpleNamespace(list=lambda params=None: SimpleNamespace(data=[product])),
            prices=SimpleNamespace(list=self._list, create=self._create, update=self._update),
        )

    def _list(self, params=None):
        wanted = params.get("active")
        return SimpleNamespace(data=[p for p in self.prices if wanted is None or p.active == wanted])

    def _create(self, params):
        self.calls.append(("create", params["recurring"]["interval"], params["unit_amount"]))
        created = price(f"price_new_{len(self.prices)}", params["recurring"]["interval"], params["unit_amount"])
        self.prices.append(created)
        return created

    def _update(self, price_id, params):
        self.calls.append(("active" if params["active"] else "archive", price_id))
        target = next(p for p in self.prices if p.id == price_id)
        target.active = params["active"]
        return target


def gateway(*prices):
    client = StubClient(prices)
    return StripeGateway(client=client), client


def active(client):
    return sorted((p.recurring.interval, p.unit_amount) for p in client.prices if p.active)


def test_a_new_amount_creates_a_price_and_archives_the_old_one():
    gw, client = gateway(price("price_m9", "month", 900), price("price_y90", "year", 9000))

    catalog = gw.set_prices(month=1200, year=9000, session=SESSION)

    assert client.calls == [("create", "month", 1200), ("archive", "price_m9")]
    assert sorted((p.interval, p.amount) for p in catalog.plans) == [("month", 1200), ("year", 9000)]


def test_the_new_price_is_live_before_the_old_one_is_archived():
    gw, client = gateway(price("price_m9", "month", 900), price("price_y90", "year", 9000))

    gw.set_prices(month=1200, year=12000, session=SESSION)

    kinds = [c[0] for c in client.calls]
    assert kinds.index("create") < kinds.index("archive")  # there is never a moment with no plan


def test_asking_for_what_is_already_live_changes_nothing():
    gw, client = gateway(price("price_m9", "month", 900), price("price_y90", "year", 9000))

    gw.set_prices(month=900, year=9000, session=SESSION)

    assert client.calls == []


def test_a_price_that_existed_before_is_switched_back_on_instead_of_created_again():
    gw, client = gateway(
        price("price_m9", "month", 900, active=False), price("price_m12", "month", 1200),
        price("price_y90", "year", 9000),
    )

    gw.set_prices(month=900, year=9000, session=SESSION)

    assert client.calls == [("active", "price_m9"), ("archive", "price_m12")]
    assert active(client) == [("month", 900), ("year", 9000)]


def test_a_second_live_price_for_the_same_plan_is_archived_too():
    gw, client = gateway(price("price_a", "month", 900), price("price_b", "month", 1200), price("price_y", "year", 9000))

    gw.set_prices(month=1200, year=9000, session=SESSION)

    assert active(client) == [("month", 1200), ("year", 9000)]
