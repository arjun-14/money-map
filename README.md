<div align="center">

<img src="docs/logo.svg" width="80" alt="">

# Money Map

### Your SaaS's first year, in about five minutes.

Launch an app. Get paid. Fast forward twelve months.<br>
Then follow **every single cent** from your customer to your balance.

## [▶ Try it live](https://money-map-two-zeta.vercel.app)

<sub>No sign up. No setup. Real Stripe sandbox, so no real money moves.<br>First visit may take a minute while the server wakes.</sub>

</div>

<br>

![The Money Map landing page: follow every dollar from your customer to your balance](docs/screenshots/landing.png)

<br>

## Why it's fun

Pricing pages show you what you **charge**. Money Map shows you what you **keep**, and what happens
to it when real life shows up: a card bounces, a customer walks away, someone pays a whole year up front.

None of it is mocked. Every invoice, fee, retry and cancellation on screen is something Stripe actually did.

<br>

## 💸 Earn your first dollar

Name your app, set a price and subscribe through real Stripe Checkout with `4242 4242 4242 4242`.
Seconds later you see the fee come out and exactly what lands in your balance.

![A first payment followed step by step: $9.00 paid, $0.56 fee, $8.44 in the balance](docs/screenshots/first-payment.png)

## ⏩ Bend time

Build a cast of up to **10 customers**. Monthly or yearly, joining whenever you like. Make a card fail,
let it recover, or send someone packing. Hit **Play** and watch a year of billing unfold, month by month.

![A full year of billing: four customers, twelve months each, with totals charged, fees and money kept](docs/screenshots/time-machine.png)

## 🌊 Watch the money flow

See any month as a river: what came in, what Stripe took and what stayed yours. Open any step to see
the transactions behind it.

![A money flow chart for March: $108.00 charged, $4.03 in fees, $103.97 kept](docs/screenshots/where-money-goes.png)

## 📈 Run it like a founder

MRR, active subscribers, churn and recovered payments, all calculated from Stripe's own data.
Gorgeous in light mode and in dark.

![Founder metrics in dark mode: MRR of $25.50 and its path over the year](docs/screenshots/metrics-dark.png)

<br>

## Under the hood

```mermaid
flowchart LR
    Web["Next.js"] --> API["FastAPI"]
    API <--> Stripe["Stripe sandbox"]
    Stripe -- "signed webhooks" --> API
    API --> DB[("DuckDB")]
    DB --> dbt["dbt models + tests"]
    dbt --> API
```

- ⏱️ **Test clocks drive time.** Twelve billing periods of real renewals, declines and retries, played on demand.
- 🔐 **Webhooks done right.** Signatures verified on the raw body, duplicate events ignored.
- 🎯 **Exact to the cent.** Money is stored as integers, and fees come from Stripe's balance transactions.
- 🧮 **Tested numbers.** dbt tests check that the money adds up, and an end to end browser run compares the live site against Stripe.
- 🧹 **Self cleaning.** Every visitor gets a private app that disappears after 24 hours.

**Stack:** Next.js · Tailwind · shadcn/ui · FastAPI · Stripe · DuckDB · dbt · Playwright · Vercel · Render

<br>

## Run it yourself

You need [uv](https://docs.astral.sh/uv/), Node 20+ and the [Stripe CLI](https://docs.stripe.com/stripe-cli)
signed in to your sandbox (`stripe login`).

```bash
cp .env.example .env                      # add your sandbox keys; the file explains each one
uv sync && npm --prefix web install
make dev                                  # open http://localhost:3000
```

| Command | What it does |
| --- | --- |
| `make test` | Python, dbt and web tests |
| `make e2e` | Real browser tests against your sandbox, with `make dev` running |
| `npm --prefix web run walk` | Walks the live site end to end and checks every total against Stripe |

Ready to ship your own? Follow the [deploy guide](docs/deploy.md).

---

<div align="center">
<sub>Money Map is an independent project, not affiliated with or endorsed by Stripe.</sub>
</div>
