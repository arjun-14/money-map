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
- Before a slice is called done, its flow runs in a real browser (`make e2e`, Playwright against a real sandbox payment), and any fee or net shown is compared with `stripe balance_transactions retrieve`. From slice 2 on, the same test also runs against the deployed site.

**Status:** slices 1 to 4 are done and deployed (slices 3 and 4 on 2026-12-01). Slice 5 is done and checked locally; pushed for deploy, live check pending. The slice 5 follow-up (card fails, then recovers), slices 6 and 7 and slice 8 are done and checked locally, not deployed yet.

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

## Slice 1 (day 1): First dollar (done)

Build:
- Script creates a SafePlate product with one price ($9/month) in the sandbox.
- Next.js page with a "Subscribe to SafePlate" button; FastAPI creates a Checkout Session and redirects. (From slice 2 the button lives on `/pricing`.)
- Pay with a Stripe test card; webhook receiver (`stripe listen` locally) stores the payment in DuckDB.
- Success page shows payment, Stripe fee and net, read from the balance transaction.
- First "What Stripe is doing" cards: Product, Price, Checkout Session, Balance Transaction.

Done when:
- [x] Subscribe → pay with test card → success page works end to end.
- [x] Fee and net match the balance transaction in the Stripe Dashboard.
- [x] Committed, with a short README.

Notes:
- Fee, net and gross come from the balance transaction, never computed. The "Lands in your bank" step is an expected date from `available_on` (shown in UTC), not a real payout.
- `search()` in the Stripe API can lag by up to a minute, so "find or create" code uses `list()` (a duplicate product came from this).

## Slice 2 (day 2): Pricing page and a public link (done)

Build:
- Add a yearly plan ($90, 2 months free). No free tier: it has no Stripe object, so there is nothing to follow (removed after slice 2).
- Add the welcome screen: "Explore SafePlate" opens the app; "Create your own app" shows as coming soon until slice 8. No login. The Welcome chips show only facts that are true (live prices); the mockup's "150 subscribers" and "12 months of history" return once slice 3 creates that data.
- Pricing page reads plans live from Stripe (no local copy of prices). `POST /checkout` takes a `price_id` and refuses any price that is not a SafePlate plan.
- Deployed: web on Vercel, API on Render (free plan). A deployed webhook destination is registered in the sandbox with its own signing secret.
- Webhook signatures are verified and duplicate events ignored (done in slice 1).
- The payment endpoint re-reads Stripe when the DuckDB row is missing, so a webhook that is late, or a wiped disk, never breaks the success page.

Done when:
- [x] Public link works with nothing running locally.
- [x] Changing a price in the Stripe Dashboard shows up on the page (about 4 seconds).

Notes:
- Render's free plan sleeps after about 15 minutes idle (about 1 minute to wake) and wipes local files, including the DuckDB file, on every restart or redeploy.
- Use the Vercel production domain, not a per-deployment URL: those sit behind Vercel login by default.

## Slice 3 (days 3 to 4): Time machine

Build:
- Test clocks with a few SafePlate customers each (max 3 customers per clock, so use several clocks).
- "Next month" button advances the clock; timeline shows each renewal and invoice.
- One customer has a card that fails on renewal; show the failure and retry.
- Cards: Subscription, Invoice, Test clock, Failed payment.

Done when:
- [x] Advancing 12 months shows 12 invoices for a monthly customer. (Ana: 12 invoices in the first year on screen; Stripe holds 13 because day 0 plus 12 renewals; the 13th is year two.)
- [x] The failed card customer shows the failure and what Stripe did next. (Lena: declined on Jan 1, Stripe tried 9 times, then cancelled the subscription, as the sandbox's billing settings say.)

Notes:
- Superseded by the scenario builder update below: the seeded shared clock, the Ana, Marco and Lena customers and the read-only screen are gone, and `make seed` now creates only the product and prices. The notes that follow are kept as history.
- Customers are Ana (monthly), Marco (yearly), Lena (monthly, card swapped to one that declines after the first payment). Priya's upgrade moves to slice 4. Time machine data is read live from Stripe; nothing is stored in DuckDB.
- A renewal invoice is a draft for about an hour before Stripe charges it, so "Advance one month" stops one hour past midnight on the 1st; stopping exactly on midnight leaves every new invoice unpaid.
- A test clock only moves forward. To restart the demo, delete the clock in the Dashboard and run `make seed`.
- Customers on a test clock do not appear in a plain customer list; pass `test_clock`.
- The API key now also needs Test clocks (write); the seed key needs Customers, Subscriptions, PaymentMethods and Test clocks (write). See `.env.example`.
- Because the sandbox's retry policy cancels Lena's subscription within one advance, the mockup's "retry succeeded" story does not happen with this card. The screen supports it (a paid invoice with more than one attempt reads as recovered) but it is untested against real Stripe.
- Deployed on 2026-12-01 together with the scenario builder update: the Render key already had the permissions, and no re-seed was needed.


## Slice 3 - update (days 3 to 4): Time machine scenario builder
 
Design: `design/TMEventsPro.dc.html`.
 
Build:
- Three customer lanes (Priya, Marco, Lena), each with a Monthly $9 / Yearly $90 switch. One test clock per customer (max 3 customers per clock).
- Event tray with "Card fails" and "Cancel" in this slice. Click an event, then a month cell to place it; click a placed event to remove it.
- "Play the year": create the test clocks and subscriptions, apply each event when its month arrives (a declining test card, or a cancellation), and advance the clock one month at a time. Months fill in as Stripe returns each invoice, and the sandbox date ticks forward.
- Totals (charged, fees, refunds, you keep), a breakdown by customer, and a "What Stripe will do" list, all built from real invoices and balance transactions, not estimates.
- Record each month's results so the timeline can be replayed without rerunning the clocks.
- Cards: Subscription, Invoice, Test clock, Failed payment.
Done when:
- [x] A monthly customer shows 12 invoices after Play; a yearly customer shows one. (Real sandbox: Priya 12, Marco 1; the Playwright test checks it on screen.)
- [x] A "Card fails" event shows the decline and what Stripe did next (retry or cancel). (Lena's card declined in August; Stripe cancelled her subscription in the same advance, so she shows 9 invoices and "card declined".)
- [x] Totals on screen match the invoices in the Stripe Dashboard to the cent. (A plain year: $306.00 charged, $16.35 fees, $289.65 kept. A run with a decline and a cancel: gross $261.00, fees $13.55, net $247.45, equal to the balance transactions from `stripe balance_transactions list`.)

Notes:
- A year is 11 clock advances, ending on Nov 1, 2027. A 12th would bill year two on the real clocks and break "totals match the Dashboard". The grid still has 12 months: December is the signup invoice.
- Stripe takes about 25 seconds to settle each month, so a year runs in about 4 minutes. The API plays it in a background thread and the page polls every 1.5 seconds. Only one run can be active at a time (a second Play returns 409; a second tab opened mid-run follows the same run).
- Each month is saved in DuckDB (`runs`, `run_months`) so a finished year replays without calling Stripe. The Render free plan wipes DuckDB on restart, so replays there are best effort, and a run cut short by a restart is marked `stalled`.
- Every Play deletes the previous run's clocks first (deleting a test clock deletes its customers). A run that fails leaves its clocks in the sandbox until the next Play.
- Card fails swaps the customer's default card to `pm_card_chargeCustomerFail` just before the renewal month. Cancel is applied after that month's renewal is charged, so the month itself is paid and later months read cancelled.
- Card fails is rejected on a yearly lane (a yearly customer has no renewal inside the year): the API returns 422 and the UI blocks it with a hover tooltip, and a tap shows the reason in the banner. Cancel is allowed on yearly.
- Once a year has played, the builder is read-only. Clear events is the only way back: it empties the events and hides the results (the saved run returns on reload). A year that stopped early stays editable.
- Refunds show $0.00 until slice 5. Fees and net come from the invoice's charge balance transaction, never computed.
- "Paid after a retry" is produced by the "Card fails, then recovers" event (slice 5 follow-up). The always-declining "Card fails" event still never recovers.
- The "What Stripe is doing" cards were removed from this screen at the owner's request; the concepts live in `docs/learning-log.md`.
- The API key now needs Customers, Subscriptions, PaymentMethods and Test clocks (write), plus read on Invoices, Charges, PaymentIntents and Balance transaction sources (see `.env.example`). The seed key needs only Products and Prices.
- Tests: 37 Python tests against a fake gateway, 25 frontend unit tests, and 10 Playwright tests (`make e2e`). Three play a full year against the real sandbox and take about 11 minutes together; the rest take seconds and stub the saved run.
- Deployed on 2026-12-01. Against the live site all 10 time machine Playwright tests passed (10.1 minutes).

## Slice 4 (days 5 to 6): Upgrades (done)

Design: `design/Upgrades.dc.html`.

Build:
- The Upgrades page (`/upgrades`, the sidebar item that was disabled). "Set up the customer" creates Priya on a monthly plan on a fresh test clock frozen at December 1, 2026.
- A day slider (Dec 2 to Dec 30) with a used/left days bar. Every slider position asks Stripe for an invoice preview of switching to yearly on that day; each line is Stripe's own description with its amount.
- "Confirm upgrade in the sandbox" moves the clock to that day, switches the subscription to the yearly price, and shows the real invoice beside a match line ("the preview said $81.59 and Stripe charged $81.59"), with fee and net from the balance transaction.
- No plain-English line explanations and no "What Stripe is doing" panel on this screen, at the owner's request; the concepts live in `docs/learning-log.md`.
- Only "Upgrade to yearly" is built. The mockup's "Upgrade / Add a seat" toggle is left out entirely (one option needs no toggle); a seat change (quantity 2, charge waits for the next invoice) is a later slice if wanted, and would bring the toggle back.

Done when:
- [x] Preview total matches the invoice Stripe creates. (Dec 14: preview $81.59, invoice $81.59, fee $2.67, net $78.92; `stripe invoices retrieve` and `balance_transactions list` agree. The e2e test checks it on screen.)
- [x] Every proration line is shown with Stripe's description and amount (credit -$5.08, yearly $86.67). The plain English explanations were built, then removed at the owner's request.

Notes:
- The mockup shows a full $90 yearly line starting today. Real Stripe does not, unless the billing cycle restarts: the preview rejects `billing_cycle_anchor` for an existing subscription ("Invalid object"), and a plain swap keeps the renewal on the 1st. So the yearly line is the remaining time ($86.67 on Dec 14, running to Dec 1, 2027), and the screen says so. Amounts are Stripe's, never the mockup's `900 * unused / 30`.
- The mockup's June (30 days) is December 2026 here (31 days), so the same clock start as the time machine runs is reused.
- Stripe accepts a `proration_date` later than the test clock's time in a preview, so the clock stays at Dec 1 while the slider previews any day. Confirm advances the clock to the chosen day (noon UTC), then previews once more and switches the plan with the same `proration_date` and `always_invoice`; that second preview is saved with the invoice, so the match survives a reload.
- Preview and update need no new key permission: both worked with the existing restricted key (Invoices read, Subscriptions write).
- Only the latest upgrade demo is kept (DuckDB table `upgrades`); "Start over" deletes the old clock (and with it the customer) and makes a new one. Once confirmed, the customer cannot be previewed or confirmed again (409), because a test clock only moves forward. On Render the table is wiped on restart like the run tables; the page then shows the set-up step again.
- Tests: 11 new Python tests (fake gateway and real-shaped Stripe objects), 8 new frontend unit tests, 1 new Playwright test against the real sandbox (about 20 seconds). `make e2e` for the older time machine tests was not rerun.
- Deployed on 2026-12-01 (with slice 3). The upgrades Playwright test passed against the live site (18 seconds): preview $81.59, invoice $81.59.

## Slice 5 (days 7 to 8): Where the money goes (done locally, deploy pending)

Design: `design/MoneyFlow.dc.html`.

Build:
- Add a refund and a dispute to seed data.
- Animated flow for a period: gross charges → fees → refunds → net → payout.
- Introduce dbt to model balance transactions and payouts.
- Open question settled: the free Render plan wipes DuckDB on every restart, so the API rebuilds it from Stripe at startup (a background thread, then dbt build). "Refresh from Stripe" on the screen does the same on demand.

Done when:
- [x] Flow totals match the sum of balance transactions to the cent. (Checked on the real sandbox three ways: dbt tests, a Playwright test that sums `stripe balance_transactions list` itself, and the sum of all rows equalling `stripe balance retrieve` available + pending, $7,983.94 at the time.)
- [x] Clicking a part of the flow lists the transactions behind it, and they add up to the step's amount.
- [x] A real payout shows in the flow. ($20.00 manual payout `po_1Uhk...`, status paid, arrival Dec 1; the screen says "$20.00 reached your bank" and the Dec and Nov balances add up to `stripe balance retrieve`, $8,069.18.)

Notes:
- Data flow: Stripe → `api/ingest.py` (raw tables `raw_balance_transactions`, `raw_payouts`, replaced on every run) → dbt in `dbt/` (2 staging views, marts `fct_flow_transactions`, `fct_period_flow`, `fct_flow_payouts`, 3 singular tests: `net_is_amount_minus_fee`, `flow_adds_up_to_net`, `payout_matches_its_balance_transaction`) → `GET /flow`, `/flow/months`, `/flow/transactions` → `web/app/where-money-goes`.
- dbt runs in the API process (`dbtRunner`), because DuckDB lets one process write the file. A failing dbt test fails the ingest loudly (the API returns 500 and the screen keeps the last good numbers).
- Real shapes (probed): a refund is a $0 fee row, Stripe keeps the fee of the original charge; a lost dispute is amount -$9.00 with a $15.00 fee, net -$24.00 (reporting_category `dispute`).
- Months are UTC, so a payment made the evening of Nov 30 local time lands in December.
- A payout is the balance transaction that takes its amount out of the balance (category `payout`), not a bundle traced back to charges. Probed: Stripe refuses `balance_transactions list --payout` for manual payouts ("can only be filtered on automatic transfers, not manual"), so an earlier design that asked for each payout's transactions would have failed the whole ingest. "Paid out" for a month is the payouts made in that month, so a December payout of November's money shows in December. "Still in your Stripe balance" is net minus paid out, and the months add up to the Stripe balance.
- Screen, as built: Sankey (bands and labels), month picker with its own chevron, a step list (Charges, Stripe fees, Refunds, Disputes, Payout, Still in your Stripe balance) where View opens the transactions 8 at a time with Previous and Next and the total of all of them. No "adds up" line and no "What Stripe is doing" card, at the owner's request; a red warning shows only if the screen's own totals disagree. If the months cannot be read, the page shows the error and Try again, never the empty-state card.
- Dates: a charge is dated by when it was made in real time (UTC), not by the test clock. Time machine renewals ("Subscription update" in Stripe's description; "Subscription creation" is the first invoice) are therefore dated the day you pressed Play, so a month mixes real payments with simulated renewals.
- Dev gotcha: a long-running `next dev` can keep a stale stylesheet and draw new Tailwind colours black. Delete `web/.next` and restart.
- Deploy needs: the Render key must have Balance transaction sources read and Payouts read (the local key does). The API rebuilds DuckDB from Stripe in a background thread at startup; with dbt in the process, watch the free plan's 512 MB memory.
- Not done: wiring the time machine's refunds ($0.00) to real amounts. That needs a refund concept inside scenario runs, so it is its own change.
- Seed: `scripts/seed_flow.py` (5 charges, 1 refunded, 1 disputed, 1 payout), idempotent by seed name in metadata. The seed key needs PaymentIntents, Refunds and Payouts write. The sandbox objects were created with the Stripe CLI because the seed key lacked PaymentIntents read; the payout used the seed's metadata and idempotency key. Once the key is widened, `make seed` finds everything and changes nothing.
- Tests: 26 new Python tests (ingest, flow API, gateway shapes, seed, dbt checks), 17 new frontend unit tests, 2 new Playwright tests (about 15 seconds). A DuckDB file left open keeps worker threads alive, so the test `client` fixture now closes its connection; without that the full suite ran out of threads at about 65 tests.

## Slice 5 - follow-up (before slice 6): Card fails, then recovers (done locally)

Why: moved here from slice 3 because slices 4 and 5 do not need it and slice 6 does. The original slice 3 asked to "show the failure and retry". The always-declining card never recovers, so "Paid after a retry" can never appear, and slice 6's "failed payment recovery rate" would be 0% on every run.

Probe (real sandbox, throwaway clock): a declined renewal leaves the invoice open with attempt 1 and Stripe's next attempt about 1.9 days later. Swapping the customer to a good card and advancing past that time gives a paid invoice with `attempt_count` 2.

Build:
- Third event in the tray: "Card fails, then recovers" (monthly lanes only, like "Card fails").
- Engine: before the month, swap to the declining card; advance to the 1st at 01:00 (first attempt fails); read the invoice's `next_payment_attempt` from Stripe (never hard-coded); swap to a good card; advance one hour past that time; read the month. The month shows "Paid after a retry", with fee and net from the successful charge's balance transaction.
- Bring the "Paid after a retry" legend entry back, add the step text to "What Stripe will do", and keep yearly lanes blocked for this event too.
Done when:
- [x] A "recovers" event shows the month as paid after a retry (attempt count 2) on real Stripe, and later months bill normally. (Lena, March: invoice `attempt_count` 2, paid; every other month attempt 1. The real-sandbox Playwright test checks it on screen, 3.7 minutes.)
- [x] Totals still match the balance transactions to the cent, including the retried charge. (A year where every month ends paid: $306.00 charged, $16.35 fees, $289.65 kept. The retried invoice's balance transaction is amount 900, fee 56, net 844, the same as the screen.)
- [x] Yearly lanes reject the event in the API and block it in the UI with the same tooltip. (422 in the API tests; two Playwright tests for the tooltip, the banner and dropping the event when a lane goes yearly.)

Notes:
- Probe (real sandbox): after the declined first attempt the next attempt was scheduled 43.6 hours later. A retry reuses the same PaymentIntent, so the invoice has one payment and `_fee_and_net` needed no change.
- Engine: the lane's clock moves to the 1st at 01:00 (attempt 1 fails), the engine reads `next_payment_attempt` from Stripe, swaps in the good card, then advances that lane's clock one hour past the retry time. Other lanes stay at 01:00 until the next month's advance. Costs about 25 extra seconds per recovering lane.
- The test fake now models a real declined renewal: the invoice stays open at attempt 1 with a retry time, a good card then pays it (attempt 2), and a card that still declines makes Stripe cancel the subscription. The older "Card fails" test now expects attempts 1 on the failed month (it asserted more than 1 before, which the real sandbox never showed at that moment).
- The event button "Card fails, then recovers" shares the "Card fails" hover text and banner for yearly lanes. Playwright selectors for "Card fails" use `/^Card fails(?!, then)/` so they do not match the new button.
- Tests: 9 new Python tests (4 of them gateway cases), 4 new frontend unit tests, 4 new stubbed Playwright tests and 1 real-sandbox one.

## Slice 6 (days 9 to 10): Founder dashboard (done locally, deploy pending)

Design: `design/Metrics.dc.html`.

Build:
- dbt models: MRR, active subscribers, churn, failed payment recovery rate, net revenue after fees.
- dbt tests: MRR never negative, invoice totals equal line totals, no duplicate active subscriptions per customer.
- Dashboard page with metrics over the test clock timeline.

Done when:
- [x] MRR matches a hand calculation from Stripe objects. (A Playwright test reads the run's subscriptions, invoices and charges with the Stripe CLI and checks every month on screen: MRR, subscribers, churn, failed and recovered payments, charged, and, over the year, fees and net against the charges' balance transactions. Checked on a real year with a recovery, a cancel and a decline: MRR $25.50 -> $18.00 when Marco cancelled in June -> $9.00 when Stripe cancelled Lena in August.)
- [x] All dbt tests pass. (4 new singular tests plus unique/not_null on the 3 new raw tables; `dbt build` runs inside every ingest and fails it loudly.)

Notes:
- Data flow: Stripe -> `api/ingest.py` (new raw tables `raw_subscriptions`, `raw_invoices`, `raw_invoice_lines`, replaced on every run) -> dbt (3 staging views, marts `fct_subscription_months`, `fct_metrics_monthly`, tests `mrr_never_negative`, `mrr_bridge_adds_up`, `invoice_total_equals_line_total`, `one_active_subscription_per_customer`) -> `GET /metrics` -> `web/app/metrics`.
- Scope, as decided: the numbers are the latest time machine year only (3 customers), read from Stripe, not a seeded fake history. The mockup's 150 subscribers do not appear; the screen says how many customers it covers. Each Play deletes the previous run's clocks, so only the newest run's clocks are read.
- Months are the test clock's, not the real calendar: Dec 2026 to Nov 2027. This is why net after fees comes from each invoice's own charge balance transaction and not from slice 5's `fct_flow_transactions`, which dates charges by real time.
- Definitions: MRR is what subscriptions live at the end of the month are worth per month (yearly price / 12, rounded to a cent). A subscription is live until the moment it is cancelled, including while a payment is being retried. Churn is cancelled in the month / live at its start (a dash when nobody was there). A payment "failed" when its first attempt did not work (`attempt_count` > 1, or still unpaid after trying); "recovered" when a later attempt got paid. `starting + new - cancelled = ending MRR` is a dbt test and a warning on screen.
- Probed on the real sandbox: `canceled_at` is on the test clock's time (a cancel at clock time T reads back T), so cancellations land in the right sandbox month.
- Not refreshed automatically: after playing a new year, press "Refresh from Stripe" (same as slice 5). The page says so. Also read at API startup, so a Render restart rebuilds it.
- No "What Stripe is doing" card, as on slices 3 to 5 at the owner's request; a "Collected in" card for the month (charged, fees, you keep) sits where the mockup has its explainer.
- Cancelled counts both kinds: a Cancel event and Stripe giving up after a declined card.
- Key permissions: nothing new (test clocks, customers, subscriptions, invoices, charges, payment intents are already needed by the time machine).
- Tests: 5 new gateway tests with real-shaped Stripe objects, 18 new API and dbt tests against the fake gateway (including that a duplicate live subscription or a line mismatch stops the build), 23 new frontend unit tests, 4 new Playwright tests (about 25 seconds). `make test` now runs 106 Python and 76 frontend tests.

## Slice 7 (days 11 to 12): Pricing playground (done locally, deploy pending)

Design: `design/Playground.dc.html`.

Build:
- `/playground`: a monthly slider ($5 to $20) and a yearly slider ($50 to $200, follows the monthly one at ten times until you move it), a 5% "customers leave" toggle, "As played" beside "New price", and the change in what you keep over the year.
- "Create this price in Stripe" makes the new Price and archives the old one; "Restore $9 and $90" (shown once the live prices differ from the seed) switches the seeded prices back on.

Done when:
- [x] Slider updates the comparison within 500 ms. (All arithmetic runs in the browser from one `GET /playground` response; Playwright measured 77 ms from moving the slider to the new delta on screen.)
- [x] Created price appears on the slice 2 pricing page. (Real sandbox: $12 / $120 created from the button showed on `/pricing` as $12.00 and $120.00; Restore brought $9.00 back, and `stripe prices list` shows one active price per plan afterwards.)

Notes:
- Data flow: Stripe -> existing ingest -> dbt mart `fct_playground_customers` (one row per customer of the latest run: plan price, paid charges, charged, fees, net, with unique/not_null tests) -> `GET /playground` -> `web/app/playground`. Like slices 5 and 6 it needs "Refresh from Stripe" after a new year is played.
- Scope, as decided: it reruns the latest year's 3 customers, not the mockup's 150. "As played" is real (checked against `stripe charges list` to the cent). The new column reruns the same paid charges at the new prices; fees there are an estimate, 2.9% + 30¢ per charge rounded to the cent, which reproduces the real fees on $9 (56¢) and $90 (291¢). A customer whose card gave out only counts the payments that worked, so a different price does not "rescue" them.
- The 5% toggle scales the new column's charged and fees (expected value), so customers can read 2.85. The played column never changes.
- Prices cannot be edited, so `StripeGateway.set_prices` finds a matching Price (active or archived), or creates one, makes sure it is live, and only then archives the others for that plan, so there is never a moment with nothing to buy. Asking for what is already live changes nothing. The seed script creates no default price, so archiving is allowed.
- Guard: `POST /prices` takes whole dollars in range only (422 otherwise), refuses past 10 changes an hour (429, in memory per API process), and answers a key without Prices (write) with a clear 502. `POST /prices/restore` is never limited.
- Not changed: `make seed` only looks at active prices, so after an archive it would create a second $9. Restore first, then seed.
- No "What Stripe is doing" line on this screen, as on slices 3 to 6; the Price-is-immutable idea lives in `docs/learning-log.md`.
- Key permissions: the API key now also needs Prices (write) (see `.env.example`). Render's key needs the same before deploy.
- Tests: 21 new Python tests (API, dbt mart, gateway with real-shaped objects, guard), 9 new frontend unit tests, 7 Playwright tests, all passing (about 30 seconds). Slider to screen: 77 to 184 ms across runs.

## Slice 8 (days 13 to 14): Create your own app (done locally, deploy pending)

Design: `design/CreateApp.dc.html`.

Build:
- No login. Each visitor gets an anonymous session ID stored in the browser.
- "Create your own app" form: app name, monthly price, optional yearly plan (2 months free), with a live preview.
- Creates a Product and Prices in the shared sandbox, tagged with `metadata.session`. Every screen filters by the visitor's session; SafePlate stays the default.
- Rate limit objects per session, and a nightly job deletes visitor data older than 24 hours.
- Never ask visitors for their own Stripe keys.

Done when:
- [x] Two browsers creating different apps never see each other's data. (Playwright, three separate browser contexts on the real sandbox: TaskTide and Lumen each saw only their own name and prices, the API returned each its own app, and a visitor with no app still saw SafePlate.)
- [x] A created app works on every screen, from subscribe to pricing playground. (Real sandbox: a $8 subscription showed a 53 cent fee and $7.47 net, equal to Stripe's balance transaction; a full year on "Helio" gave $272.00 charged and $15.34 fees on the time machine, metrics, playground and money flow, equal to Stripe's own charges. The upgrade demo was checked up to the preview, not the confirm.)
- [x] The cleanup job removes test data older than 24 hours. (The real cleanup code, run with the clock moved 2 days on, archived all 8 test apps and deleted every visitor test clock; SafePlate's product, prices and clocks were untouched. The GitHub schedule and the token endpoint are covered by unit tests only until deployed.)

Notes:
- Session: a `mm_session` cookie (`mm_` plus 22 letters and digits, kept 24 hours, mirrored in localStorage). Browser calls go through the Next `/api/*` rewrite, which forwards it; server components read it and pass it to `getPlans(session)` so it is part of the cache key. No cookie means SafePlate. The cookie is only set once the app exists, and a returning visitor reuses their id, so the daily limit follows them.
- Tagging: Product and Prices carry `metadata.session`; the Product also remembers its first prices (`month`, `year`) so Restore works. Run clocks are named `<run>@<session> <lane>` and upgrade clocks end with the session, so cleanup and "SafePlate's latest run" never mix them up. DuckDB: a `session` column on runs, upgrades, payments and every `raw_*` table (`''` is SafePlate); the dbt marts group by it.
- Shared ledger: a balance transaction has no owner, so every customer made for a visitor is written to `visitor_customers`. A visitor's ingest reads only those customers' charges; SafePlate's ingest drops them. Visitors have no payouts (Stripe pays out the whole account), so their money is "on the way". Limit: if the free host wipes DuckDB, charges from visitors already cleaned up reappear in SafePlate's flow, and a visitor's checkout customer is only claimed by the webhook.
- Limits (in memory): 3 apps a day per visitor, 3 time machine years an hour (SafePlate unlimited), 10 price changes an hour (SafePlate has its own), and at most 25 live apps in the sandbox. Making a new app removes the old one first and still counts against the day.
- Cleanup: `POST /admin/cleanup` with `Bearer $CLEANUP_TOKEN` (closed if unset); also runs when an app is created. Expired apps are found from Stripe (Product created more than 24 hours ago), so a wiped database cannot hide one. It archives the Product and Prices (Stripe will not delete a Product with Prices), deletes the test clocks, and deletes the saved rows. `.github/workflows/cleanup.yml` calls it nightly at 03:17 UTC and retries while the free host wakes up.
- Screens: `/create` (slider $5 to $20 to match the API, the mockup has $3 to $30), a sidebar block with the app name and "Back to SafePlate", and the app name in place of "SafePlate" on every screen. An app that expired shows a note and a link to create a new one.
- Key permissions: the API key now also needs Products (write). Render's key needs the same before deploy, plus `CLEANUP_TOKEN` there and `API_URL` and `CLEANUP_TOKEN` as GitHub secrets.
- Found on the real sandbox: expanding the source of every balance transaction made SafePlate's refresh take over 2 minutes, so the ledger split looks up the visitors' charges instead. The where-money-goes spec now leaves visitors' charges out of its Stripe totals.
- Tests: 73 new Python tests (179 in all), 22 new web unit tests (98 in all), 5 new Playwright tests (the full-year one takes about 4 minutes).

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
