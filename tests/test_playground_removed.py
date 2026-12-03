"""The pricing playground was dropped in V7b: its API, price changes included, answers nothing."""

import pytest


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("get", "/playground", None),
        ("post", "/prices", {"month": 1200, "year": 12000}),
        ("post", "/prices/restore", None),
    ],
)
def test_the_playground_api_is_gone(client, method, path, body):
    response = client.request(method, path, json=body)

    # An unknown route, not a route saying "you have not created an app yet".
    assert response.status_code == 404
    assert response.json() == {"detail": "Not Found"}
