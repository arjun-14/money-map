.PHONY: seed dev test e2e

# Run before `make dev`: DuckDB lets only one process write to the file at a time.
seed:
	PYTHONPATH=. uv run python scripts/seed_stripe.py

# API (8000), Stripe webhook listener, and web app (3000). Ctrl-C stops all three.
dev:
	@trap 'kill 0' INT TERM EXIT; \
	uv run uvicorn api.server:app --port 8000 & \
	stripe listen --events checkout.session.completed --forward-to localhost:8000/webhooks/stripe & \
	npm --prefix web run dev & \
	wait

test:
	uv run pytest -q
	npm --prefix web test

# Real sandbox payment through a headless browser. Needs `make dev` running in another terminal.
e2e:
	npm --prefix web run e2e
