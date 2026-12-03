# Money Map

Learning tool and portfolio prototype. A new SaaS founder creates their own small app on a
**Stripe sandbox**, pays its first subscription, plays a year of customers on test clocks, and
follows every dollar from customer to balance. No real money moves. Money Map is not Stripe
material and is not affiliated with Stripe.

Plans: [PLAN.md](PLAN.md) (slices 1 to 9) and [PLAN_V2.md](PLAN_V2.md) (the current app).

## Run it

1. Prerequisites: [uv](https://docs.astral.sh/uv/), Node 20+, and the
   [Stripe CLI](https://docs.stripe.com/stripe-cli) logged in to your sandbox (`stripe login`).
2. `cp .env.example .env`, then fill it in (sandbox keys only):
   - `STRIPE_API_KEY`: restricted key with **Checkout Sessions, Customers, Test clocks, Subscriptions,
     PaymentMethods, Products and Prices: write** and read on **Invoices, Charges, PaymentIntents,
     Balance transactions, Balance transaction sources**. [.env.example](.env.example) says what needs which.
   - `STRIPE_WEBHOOK_SECRET`: output of `stripe listen --print-secret`.
3. `uv sync && npm --prefix web install`
4. `make dev`, then open http://localhost:3000, create your app and pay with `4242 4242 4242 4242`.

Plans are read live from Stripe, so changing prices in the Dashboard shows up on `/pricing` within seconds.

To put it on the internet (Vercel for the web app, Render for the API, plus a Stripe webhook endpoint), follow [docs/deploy.md](docs/deploy.md).

## How it works

1. **Create your app** makes a Product and its Prices in Stripe, tagged with an anonymous session id
   kept in a cookie. Every API request carries it. Apps are deleted after 24 hours.
2. **Subscribe** makes a customer on a new test clock, then a Checkout Session for them. Stripe sends
   `checkout.session.completed` to `/webhooks/stripe`; the API verifies the signature on the raw body,
   skips events it has already seen, and saves gross, fee and net (integer cents) from the balance
   transaction to DuckDB.
3. **Time machine** carries that subscription forward a year, one billing period at a time, and adds
   up to nine more customers, each on a clock of their own.
4. **Where the money goes and Founder metrics** read the latest year, copied from
   Stripe into DuckDB and modelled with dbt.

## Tests

`make test` runs the Python tests (including the dbt models and their tests) and the web tests.

`make e2e` drives a real browser against your sandbox. It needs `make dev` running; repeated runs fill the
limit on live apps, so start it as `MAX_LIVE_APPS=200 APPS_PER_DAY=100 make dev`.

The public site shares the sandbox and allows 25 live apps, so after a lot of local browser runs it can answer
"The sandbox is full" until the test apps expire.

`npm --prefix web run walk` walks one visitor's whole journey on the public link and checks the totals against
Stripe. `WEB_URL=http://localhost:3000` walks `make dev` instead.
