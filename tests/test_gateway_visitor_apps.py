"""The real gateway keeps a visitor's app, its prices and its cleanup to that visitor's own Stripe objects."""

from types import SimpleNamespace

import pytest
from stripe import StripeObject

from api.gateway import StripeGateway, VisitorApp

A = "mm_" + "a" * 22
B = "mm_" + "b" * 22


def obj(data: dict) -> StripeObject:
    return StripeObject.construct_from(data, "rk_test_unused")


def paged(items):
    return SimpleNamespace(auto_paging_iter=lambda: iter(items), data=list(items))


def product(product_id, session=None, created=1800000000, active=True, app="visitor", **meta):
    metadata = {"app": app, **({"session": session} if session else {}), **meta}
    return obj({"id": product_id, "object": "product", "name": product_id, "description": None,
                "active": active, "created": created, "metadata": metadata})


class Stripe:
    def __init__(self, products, clocks=(), prices=()):
        self.products, self.clocks, self.prices = list(products), list(clocks), list(prices)
        self.writes: list[tuple] = []
        self.v1 = SimpleNamespace(
            products=SimpleNamespace(list=lambda params=None: paged([p for p in self.products if p.active]),
                                     create=self._create_product, update=self._update_product),
            prices=SimpleNamespace(list=self._list_prices, create=self._create_price, update=self._update_price),
            test_helpers=SimpleNamespace(test_clocks=SimpleNamespace(
                list=lambda params=None: paged(self.clocks), delete=lambda clock_id: self.writes.append(("clock", clock_id)),
            )),
        )

    def _create_product(self, params):
        self.writes.append(("product", params["metadata"]))
        created = product("prod_new", params["metadata"]["session"], **{k: v for k, v in params["metadata"].items() if k not in ("session", "app")})
        self.products.append(created)
        return created

    def _update_product(self, product_id, params):
        self.writes.append(("archive product", product_id))
        next(p for p in self.products if p.id == product_id).active = params["active"]

    def _list_prices(self, params=None):
        return paged([p for p in self.prices if p["product"] == params["product"] and (not params.get("active") or p.active)])

    def _create_price(self, params):
        self.writes.append(("price", params["metadata"], params["unit_amount"]))
        created = obj({"id": f"price_{len(self.prices)}", "active": True, "unit_amount": params["unit_amount"], "currency": "usd",
                       "recurring": {"interval": params["recurring"]["interval"]}, "product": params["product"]})
        self.prices.append(created)
        return created

    def _update_price(self, price_id, params):
        self.writes.append(("archive price" if not params["active"] else "activate price", price_id))
        next(p for p in self.prices if p.id == price_id).active = params["active"]


def clock(name, clock_id="clk"):
    return obj({"id": clock_id, "name": name})


def price(price_id, product_id, interval, amount):
    return obj({"id": price_id, "active": True, "unit_amount": amount, "currency": "usd",
                "recurring": {"interval": interval}, "product": product_id})


def test_visitor_apps_are_listed_with_who_owns_them_and_when_they_began():
    client = Stripe([
        product("prod_sp", app="safeplate"),                      # SafePlate has no session: not a visitor
        product("prod_a", A, created=100), product("prod_b", B, created=200),
        product("prod_old", A, created=50, active=False),         # an archived app is already gone
    ])

    assert StripeGateway(client=client).list_visitor_apps() == [VisitorApp(A, 100), VisitorApp(B, 200)]


def test_deleting_a_visitors_data_archives_their_app_and_deletes_only_their_clocks():
    client = Stripe(
        [product("prod_a", A), product("prod_b", B), product("prod_sp", app="safeplate")],
        clocks=[
            clock(f"Money Map run r1@{A} Priya", "clk_run_a"),
            clock(f"Money Map upgrade u1 {A}", "clk_up_a"),
            clock(f"Money Map run r2@{B} Priya", "clk_run_b"),
            clock("Money Map run r3 Priya", "clk_run_sp"),
            clock("Money Map upgrade u3", "clk_up_sp"),
            clock(f"Money Map first {A}", "clk_first_a"),
            clock(f"Money Map first {B}", "clk_first_b"),
        ],
        prices=[price("price_a_m", "prod_a", "month", 1200), price("price_b_m", "prod_b", "month", 700)],
    )

    StripeGateway(client=client).delete_visitor_data(A)

    assert ("archive product", "prod_a") in client.writes
    assert ("archive price", "price_a_m") in client.writes
    assert sorted(w[1] for w in client.writes if w[0] == "clock") == ["clk_first_a", "clk_run_a", "clk_up_a"]
    assert ("archive product", "prod_b") not in client.writes and ("archive price", "price_b_m") not in client.writes


def test_a_clock_that_will_not_delete_leaves_the_app_listed_so_the_next_cleanup_tries_again():
    client = Stripe([product("prod_a", A, created=100)], clocks=[clock(f"Money Map first {A}", "clk_first_a")])

    def down(clock_id):
        raise RuntimeError("Stripe is down")

    client.v1.test_helpers.test_clocks.delete = down
    gateway = StripeGateway(client=client)

    with pytest.raises(RuntimeError):
        gateway.delete_visitor_data(A)

    assert gateway.list_visitor_apps() == [VisitorApp(A, 100)]


def test_a_new_app_remembers_the_prices_it_started_with():
    client = Stripe([])
    gateway = StripeGateway(client=client)

    gateway.create_app(A, "TaskTide", 1200, yearly=True)

    assert client.writes[0] == ("product", {"session": A, "app": "visitor", "month": "1200", "year": "12000"})
    assert gateway.original_prices(A) == {"month": 1200, "year": 12000}


def test_an_app_without_a_yearly_plan_remembers_that_too():
    client = Stripe([])
    gateway = StripeGateway(client=client)

    gateway.create_app(A, "TaskTide", 1200, yearly=False)

    assert gateway.original_prices(A) == {"month": 1200, "year": None}


def test_a_visitors_price_change_uses_their_product_and_tags_the_new_price():
    client = Stripe([product("prod_a", A, month="1200", year="12000"), product("prod_b", B)],
                    prices=[price("price_a_m", "prod_a", "month", 1200), price("price_a_y", "prod_a", "year", 12000)])

    StripeGateway(client=client).set_prices(month=1500, year=15000, session=A)

    created = [w for w in client.writes if w[0] == "price"]
    assert [(w[1], w[2]) for w in created] == [({"session": A, "app": "visitor"}, 1500), ({"session": A, "app": "visitor"}, 15000)]
