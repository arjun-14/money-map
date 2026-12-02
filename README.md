# Money Map

Learning tool and portfolio prototype. A new SaaS founder runs a pretend SaaS
(**SafePlate**) on a **Stripe sandbox** and follows every dollar from customer to bank.
All data comes from a Stripe sandbox; no real money moves. Money Map is not Stripe
material and is not affiliated with Stripe.

Plan: [PLAN.md](PLAN.md). Slice 1 (first dollar) is built; Slice 2 (pricing page, public link) is built and deployed.

## Run it

1. Prerequisites: [uv](https://docs.astral.sh/uv/), Node 20+, and the
   [Stripe CLI](https://docs.stripe.com/stripe-cli) logged in to your sandbox (`stripe login`).
2. `cp .env.example .env`, then fill it in (sandbox keys only):
   - `SEED_STRIPE_API_KEY`: restricted key with **Products: write** and **Prices: write**.
   - `STRIPE_API_KEY`: restricted key with **Checkout Sessions, Customers, Test clocks, Subscriptions,
     PaymentMethods, Products and Prices: write** and read on **Invoices, Charges, PaymentIntents,
     Balance transactions, Balance transaction sources, Payouts**. [.env.example](.env.example) says what needs which.
   - `STRIPE_WEBHOOK_SECRET`: output of `stripe listen --print-secret`.
3. `uv sync && npm --prefix web install`
4. `make seed` creates the SafePlate product with its $9/month and $90/year prices in Stripe (safe to re-run).
5. `make dev`, then open http://localhost:3000 and pay with `4242 4242 4242 4242`.

Plans are read live from Stripe, so changing prices in the Dashboard shows up on `/pricing` within seconds.
Your API key also needs **Products: Read** and **Prices: Read** for that.

To put it on the internet (Vercel for the web app, Render for the API, plus a Stripe webhook endpoint), follow [docs/deploy.md](docs/deploy.md).

## How the first payment flows

1. **Subscribe** on `/pricing` calls `POST /api/checkout` with a `price_id`; FastAPI checks it is one of SafePlate's plans, creates a Checkout Session and returns its URL.
2. The customer pays on Stripe's hosted page and returns to `/success?session_id=...`.
3. Stripe sends `checkout.session.completed` to `/webhooks/stripe`. The API verifies the
   signature on the raw body, skips events it has already seen, re-fetches the payment from
   Stripe, and saves gross, fee and net (integer cents) from the balance transaction to DuckDB.
4. The success page reads the saved payment (polling for a few seconds if the webhook is a
   moment behind).

## Tests

`make e2e` drives a real browser through Subscribe, Stripe Checkout (test card) and the success page.
It needs `make dev` running, and creates a real payment in your sandbox each run.

`make test` runs the Python API tests (webhook signature, replayed events, ignored event
types, fee and net mapping, checkout) and the web money-formatting tests.
