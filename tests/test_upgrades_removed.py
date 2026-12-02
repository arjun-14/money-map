"""The upgrade demo was dropped in V6: its API answers nothing."""

import pytest


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("post", "/upgrades", None),
        ("get", "/upgrades/latest", None),
        ("get", "/upgrades/abc/preview?day=14", None),
        ("post", "/upgrades/abc/confirm", {"day": 14}),
    ],
)
def test_the_upgrade_api_is_gone(client, method, path, body):
    response = client.request(method, path, json=body)

    # An unknown route, not a route saying "no such upgrade".
    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}
