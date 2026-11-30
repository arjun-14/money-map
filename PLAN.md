# Money Map: Vertical Plan

**Goal in one sentence:** Money Map shows a new SaaS founder how Stripe works by running a real (sandbox) business on it and following every dollar from the customer to the bank.

The pretend SaaS is **SafePlate**, an allergen classifier built at TIDALHACK:26. There is a working app on day 1, then each slice teaches one Stripe concept and adds it to the app, from data to screen.

## Story

"I built SafePlate at a hackathon. If I wanted to charge for it, how would Stripe actually work? I was new to Stripe, so I built the tool I wished existed: you subscribe, time travels, cards fail, customers upgrade, and you watch exactly where every dollar goes."

## How we work (vertical slices)

- Every slice touches every layer: Stripe sandbox → webhooks and API → DuckDB → dbt (from slice 5) → FastAPI → Next.js screen.
- End every slice with the app running, deployed (from slice 2) and committed.
- Each slice adds cards to a "What Stripe is doing" panel that explains the Stripe object behind the screen in one plain sentence.
- Each slice ends with 3 lines in `docs/learning-log.md`: what was learned about Stripe.
- We can stop after any slice and still have a demo.

## Stack

Stripe sandbox, Stripe CLI, Python, FastAPI, DuckDB, dbt (DuckDB adapter, from slice 5), Next.js + Tailwind + shadcn/ui (Framer Motion later). Hosting: Vercel for web, a free host for the API.

## Slices at a glance

| Slice | Days | What we add | Stripe concept | What we can show |
| --- | --- | --- | --- | --- |
| 1 | 1 | Subscribe button and first payment | Product, Price, Checkout, Balance Transaction | Pay with a test card, see the fee and what you keep |
| 2 | 2 | Pricing page, public link | Prices (monthly, yearly), webhooks | Deployed pricing page built from Stripe data |
| 3 | 3 to 4 | Time machine | Subscriptions, Invoices, test clocks, failed payments | Fast forward a year: renewals and a failed card retry |
| 4 | 5 to 6 | Upgrades | Prorations, invoice previews | Upgrade mid month, each proration line explained |
| 5 | 7 to 8 | Where the money goes | Fees, refunds, payouts | Animated flow from $9 charged to money in the bank |
| 6 | 9 to 10 | Founder dashboard | Stripe data model | MRR, churn, failed payment recovery in dbt |
| 7 | 11 to 12 | Pricing playground | Price changes | "What if SafePlate cost $12?" |
| 8 | 13 to 14 | Create your own app | Products, Prices, metadata | A visitor names their own app and every screen runs on it |
| 9 | 15 to 16 | Polish and demo | | Dark mode, motion, README, backup video |

## Slice 1 (day 1): First dollar

Build:
- Script creates a SafePlate product with one price ($9/month) in the sandbox.
- Next.js page with a "Subscribe to SafePlate" button; FastAPI creates a Checkout Session and redirects.
- Pay with a Stripe test card; webhook receiver (`stripe listen` locally) stores the payment in DuckDB.
- Success page shows payment, Stripe fee and net, read from the balance transaction.
- First "What Stripe is doing" cards: Product, Price, Checkout Session, Balance Transaction.

Done when:
- [ ] Subscribe → pay with test card → success page works end to end.
- [ ] Fee and net match the balance transaction in the Stripe Dashboard.
- [ ] Committed, with a short README.

## Slice 2 (day 2): Pricing page and a public link

Build:
- Add a yearly plan ($90) and a free tier.
- Add the welcome screen: "Explore SafePlate" opens the app; "Create your own app" shows as coming soon until slice 8. No login.
- Pricing page reads plans from Stripe.
- Deploy web to Vercel and API to a free host; register the deployed webhook endpoint in the sandbox.
- Verify webhook signatures; ignore duplicate events.

Done when:
- [ ] Public link works with nothing running locally.
- [ ] Changing a price in the Stripe Dashboard shows up on the page.

## Slice 3 (days 3 to 4): Time machine

Build:
- Test clocks with a few SafePlate customers each (max 3 customers per clock, so use several clocks).
- "Next month" button advances the clock; timeline shows each renewal and invoice.
- One customer has a card that fails on renewal; show the failure and retry.
- Cards: Subscription, Invoice, Test clock, Failed payment.

Done when:
- [ ] Advancing 12 months shows 12 invoices for a monthly customer.
- [ ] The failed card customer shows the failure and what Stripe did next.

## Slice 4 (days 5 to 6): Upgrades

Build:
- "Upgrade to yearly" partway through a month.
- Invoice preview before confirming, each proration line explained in plain English ("credit for 18 unused days of monthly: $5.40").

Done when:
- [ ] Preview total matches the invoice Stripe creates.
- [ ] Every proration line has a plain English explanation.

## Slice 5 (days 7 to 8): Where the money goes

Build:
- Add a refund and a dispute to seed data.
- Animated flow for a period: gross charges → fees → refunds → net → payout.
- Introduce dbt to model balance transactions and payouts.

Done when:
- [ ] Flow totals match the sum of balance transactions to the cent.
- [ ] Clicking a part of the flow lists the transactions behind it.

## Slice 6 (days 9 to 10): Founder dashboard

Build:
- dbt models: MRR, active subscribers, churn, failed payment recovery rate, net revenue after fees.
- dbt tests: MRR never negative, invoice totals equal line totals, no duplicate active subscriptions per customer.
- Dashboard page with metrics over the test clock timeline.

Done when:
- [ ] MRR matches a hand calculation from Stripe objects.
- [ ] All dbt tests pass.

## Slice 7 (days 11 to 12): Pricing playground

Build:
- Slider for monthly and yearly price.
- Rerun existing customers under the new price; compare revenue, fees and net.
- "Create this price in Stripe" button.

Done when:
- [ ] Slider updates the comparison within 500 ms.
- [ ] Created price appears on the slice 2 pricing page.

## Slice 8 (days 13 to 14): Create your own app

Build:
- No login. Each visitor gets an anonymous session ID stored in the browser.
- "Create your own app" form: app name, monthly price, optional yearly plan (2 months free), with a live preview.
- Creates a Product and Prices in the shared sandbox, tagged with `metadata.session`. Every screen filters by the visitor's session; SafePlate stays the default.
- Rate limit objects per session, and a nightly job deletes visitor data older than 24 hours.
- Never ask visitors for their own Stripe keys.

Done when:
- [ ] Two browsers creating different apps never see each other's data.
- [ ] A created app works on every screen, from subscribe to pricing playground.
- [ ] The cleanup job removes test data older than 24 hours.

## Slice 9 (days 15 to 16): Polish and demo

Build:
- Dark mode, purposeful animation, loading, empty and error states everywhere.
- README with architecture diagram, learning log, and a note that all data is from a Stripe sandbox.
- Demo rehearsal and a 90 second backup video.

Done when:
- [ ] Demo runs under 5 minutes, three times in a row, with no errors.

## Stripe docs

- Checkout quickstart: https://docs.stripe.com/checkout/quickstart
- Test cards: https://docs.stripe.com/testing
- Test clocks: https://docs.stripe.com/billing/testing/test-clocks
- Prorations: https://docs.stripe.com/billing/subscriptions/prorations
- Webhooks: https://docs.stripe.com/webhooks
- Balance transactions: https://docs.stripe.com/api/balance_transactions
- Stripe CLI: https://docs.stripe.com/stripe-cli
