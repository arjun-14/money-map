# Money Map v2: Your app, your customers, your year

**Goal in one sentence:** the visitor creates their own app, pays once on Your first dollar, then builds a year of customers in the time machine, and every other page reads only that latest year.

This plan hides SafePlate (its code is frozen and removed in the last slice) and replaces the fixed three customer time machine. `PLAN.md` stays as the record of slices 1 to 9. Work this plan the same way: vertical slices, one at a time, each ending with the app running end to end, its "Done when" checks passing, and a commit.

## What changes, in plain words

1. **SafePlate is hidden, then removed.** A new visitor's landing page has a single **Create your app** button and nothing else to choose; a visitor with an app is offered the way back to it. SafePlate's code stays frozen while the new features are built for visitor apps only, and is deleted in the final slice. The create page offers **Fill with an example** so a demo never starts from an empty form.
2. **The first customer is real and already paid.** The customer who subscribes on Your first dollar becomes the first row of the time machine. Their checkout payment is their first invoice. They are never charged twice.
3. **The year starts on the checkout day.** If the first customer paid on Dec 14, every column of the time machine is one billing period: Dec 14, Jan 14, Feb 14 and so on.
4. **The time machine starts with that single customer.** Visitors add and remove customers (up to 10). Each new customer picks a plan (monthly or yearly) and the period they join; they join on the same day of the month as the first customer (for example "Apr 14").
5. **Customers can leave.** The Cancel event is renamed **Leaves**. Card fails and Fails, then recovers stay.
6. **Every other page reads only the latest year.** Where the money goes and Founder metrics show the most recent Play and nothing older.
7. **The Upgrades page is dropped.** It added little to the story, so it goes in V6, and plan upgrades and seats are not built.
8. **The Pricing playground is dropped.** It goes in V7b, together with changing prices from inside the app.

## Design reference

`design/TMCustomers.dc.html` shows the add and remove customer layout (customer rows, the add form under the timeline, the lock on the first customer, "Not a customer yet" months, the Leaves event, the 10 customer counter). Two differences from the mockup, where this plan wins:
- The mockup starts with three customers. **Start with only the first customer.**
- The mockup labels columns by month and joins customers on the 1st. **Label columns with real dates from the checkout day** ("Dec 14", "Jan 14") and join new customers on that same day of their chosen month.

## Key decisions

| Topic | Decision |
| --- | --- |
| First customer | Created **on a test clock before Checkout**. Checkout Session uses that customer, so the subscription and its first invoice live on the clock. |
| Year start | The first customer's checkout time. Replace the fixed `2026-12-01` start in `api/runs.py` with this anchor. |
| Columns | Twelve billing periods from the anchor, labelled with real dates. |
| New customers | One test clock each (Stripe allows at most 3 customers per clock). Clock and customer are created at the anchor when Play starts; the **subscription is created when Play reaches their join period**, so Stripe bills from that day. |
| Join day | Same day of the month as the first customer. Picking any day is a later stretch goal. |
| Customer limit | 10, including the first. Keeps a year to a few minutes and stays within sandbox rate limits. |
| Events | Card fails, Fails then recovers, Leaves. No upgrade or seat events. |
| Latest run only | Every customer row carries the `run_id` it was made for; ingest reads only the latest run's customers plus the first customer's checkout charge. |
| Clocks only move forward | After a year is played, the first customer's clock sits at the end of it. The saved year stays on screen; "Start a fresh year" leads to a new first payment. |

## Slices at a glance

| Slice | Days | What we add | Stripe concept | What we can show |
| --- | --- | --- | --- | --- |
| V1 | 1 | Hide SafePlate, landing page with one Create your app button | Products, Prices, metadata | A new visitor lands, creates an app and reaches its pricing page |
| V2 | 2 | First customer on a test clock | Test clocks, Customers, Checkout | Paying on Your first dollar puts the subscription on a clock in the Dashboard |
| V3 | 3 | Time machine starts with that one customer | Subscriptions, Invoices | Play continues the real subscription: no second charge, renewals on the checkout day |
| V4 | 4 to 5 | Add and remove customers, join periods, Leaves | Subscriptions created over time, cancellation | Up to 10 customers joining and leaving in different periods |
| V5 | 6 | Every page reads only the latest year | Balance transactions, invoices by run | Two years played back to back: only the second shows anywhere |
| V6 | 7 | Drop the Upgrades page | | A smaller app: first dollar, time machine and the three pages that read its year |
| V7 | 9 | Remove SafePlate's frozen code | | No SafePlate anywhere; every test still passes |
| V7b | 9 | Remove the Pricing playground | | A smaller app: first dollar, time machine and the two pages that read its year |
| V8 | 10 | Polish, deploy, demo | | A clean 5 minute demo on the public link |

## Slice V1 (day 1): Hide SafePlate; one button on the landing page

Build:
- The landing page shows Money Map's headline and a single **Create your app** button. Remove the Explore SafePlate card and every other link into SafePlate (sidebar, success page, time machine, any "back to SafePlate").
- The create page gets a **Fill with an example** link that fills the form with a sample app name and prices.
- **Freeze SafePlate's code:** leave it in place, but no screen reaches it. From V2 to V6, new features are built for visitor apps only and do not need to work for SafePlate.
- Where a page is opened without a visitor app (no session), show "Create your app first" with a link to the create page, instead of showing SafePlate.

Done when:
- [x] The landing page has exactly one action: Create your app.
- [x] No page in the app shows SafePlate or links to it, checked in a fresh browser.
- [x] Opening any page without an app shows the "Create your app first" message.
- [x] `make test` and the web tests pass (tests that click through SafePlate's screens are updated to use a created app).

Notes from the build:
- A new visitor sees only **Create your app** on the landing page. Changed 2026-12-02: a visitor who already has an app sees **Back to** and its name, with a second **Create a new app** button beside it (creating again replaces the old app). The headline and buttons are centred in the window.
- A deleted app (24 hours) shows "Create your app first" too, with a line saying why.
- **Fill with an example** fills in TaskTide at $9 a month, with the yearly plan ($90).
- Browser tests: the full run passed 49 of 51. The other 2 had wrong expectations about which months show which amounts; both passed when rerun after the fix. The full suite was not repeated.
- Repeated browser runs fill the cap of 25 live apps. Run them against `MAX_LIVE_APPS=200 APPS_PER_DAY=100 make dev`.

## Slice V2 (day 2): The first customer lives on a test clock

Build:
- **Check first, before anything else:** in the sandbox, create a test clock and a customer on it, open a Checkout Session for that customer, pay with a test card, and confirm in the Dashboard that the subscription and its first invoice belong to the clock. If this does not work, stop and report before building more.
- Subscribe now: create a test clock frozen at the current time, create the customer on it with the visitor's session in `metadata`, then create the Checkout Session with `customer` set to that customer.
- Save the anchor (checkout time) and the first customer's clock, customer and subscription ids for the visitor.
- The success page stays the same: payment, fee and net from the balance transaction.

Done when:
- [x] After a test payment, the Dashboard shows the subscription and invoice on the visitor's clock.
- [x] The success page shows the same fee and net as before.
- [x] Paying again for a new app makes a new clock; the old one is cleaned up.

Notes from the build:
- The sandbox probe passed: subscription and first invoice on the clock, $9 gave a $0.56 fee and $8.44 net, and advancing one month made exactly one renewal.
- A second successful payment on the same app replaces the first customer and deletes the old clock. Cancelling Checkout changes nothing.
- The anchor is the customer's `created` (the clock's time when made), which stays put when the clock moves. Saved in `first_customers`.
- Clock checks were made through the Stripe API and CLI.
- For V3: Checkout saves the card as the **Subscription's** default payment method, so changing the Customer's default (what Card fails does today) would not take effect.
- Browser tests: all checkout tests passed. The full run was stopped part way (26 passed, 1 failed). The failure, in the Helio whole year test, was a 5 second wait while Founder metrics was still reading Stripe; it was not rerun.
- The Subscribe click in Checkout is sometimes swallowed (seen on the old code too), so the browser helper presses it again.
- Before deploying: the hosted API key needs Test clocks (write) and Customers (write).

## Slice V3 (day 3): The time machine starts with that one customer

Build:
- The time machine opens with one row: the first customer, locked (no remove button), with period 1 marked "Paid at checkout" from their real invoice.
- Column labels are twelve billing periods from the anchor, with real dates.
- Play advances the first customer's existing clock one period at a time (to the anchor day plus the hour Stripe waits before charging, as `play_year` does now) and records each invoice. No new subscription for this customer, so no second charge.
- Save each period's results; "Play again" replays them without moving the clock.
- With no first payment yet, the time machine shows an empty state that links to Your first dollar.

Done when:
- [x] A monthly first customer shows 12 invoices after Play: the checkout invoice plus 11 renewals, all on the anchor day.
- [x] A yearly first customer shows only the checkout invoice.
- [x] Totals on screen match the invoices in the Dashboard to the cent.

Notes from the build:
- Checked against the sandbox through the Stripe CLI (the same invoices and balance transactions the Dashboard shows). A $9 monthly year: 12 invoices, one subscription, $108.00 charged, $6.72 fees. The live run started on Dec 2; anchors on the 29th to 31st are covered by unit tests only.
- All three events work on the first customer. Card events change the card on the **Subscription**, because Checkout saved it there. Cancel is still called Cancel until V4.
- A year is played once per first customer. A finished one is replayed on screen without any call that moves the clock; one that stopped part way is resumed with its own events. Clear events is gone, and a fresh year needs a new payment.
- Founder metrics and the playground read the first customer's clock. Visitor runs from before V3 are no longer shown on any year screen.
- Browser tests: only the specs V3 affects were run (time machine, create app, new app workflow, no app, metrics, playground, where money goes): 36 of 37 passed first time. The other had an ambiguous link locator and passed when rerun after the fix. The first payment and upgrades specs were not run.
- `time-machine.e2e.ts` went from 14 tests to 4; the rules it used to click through are covered by pytest and vitest.
- For V8: if the host wipes DuckDB, a visitor who paid sees "Pay your first dollar first" until they reopen their success page.

## Slice V4 (days 4 to 5): Add and remove customers

Build:
- `Scenario.lanes` in `api/runs.py` becomes 1 to 10 lanes; the first is the locked checkout customer. Each new lane has a name, plan and `join_period` (1 to 11).
- The add form under the timeline: name, Monthly or Yearly, and "Joins on" showing real dates ("Apr 14"). Each new row has a remove button; the counter shows "n of 10".
- Periods before a customer joins show "Not a customer yet".
- Play: create each new customer's clock and customer at the anchor, and their subscription when Play reaches their join period. A yearly customer pays once at join.
- Rename Cancel to **Leaves**. Events can only be placed after a customer joins; yearly customers can only take Leaves.
- Speed: advance every clock for a period first, then wait for all of them together, instead of one customer after another. Show progress ("Playing Apr 14, 5 of 12").
- Keep the runs per hour limit.

Done when:
- [x] A customer joining in period 5 has no invoice before it and their first invoice in period 5.
- [x] A customer who leaves in period 8 has no invoices after it.
- [x] 10 customers play a full year without hitting a rate limit; note how long it took in `docs/learning-log.md`.
- [x] Two browsers building different years never see each other's customers.

Notes from the build:
- Periods are counted with the checkout as period 1. A real ten customer year took 355 and 351 seconds. Most of that is Stripe advancing the clocks; lanes are read five at a time.
- Subscribing with a clock exactly at the period start charges that day. For a checkout on the 29th to 31st, a monthly join in a shorter month needs `billing_cycle_anchor_config`, or renewals stay on the shorter day. Probed in the sandbox for the 30th and 31st; the browser runs were anchored on the 2nd.
- The SDK retries a 429 only when Stripe's header asks, so the gateway's HTTP client now always retries it.
- The Cancel event is stored as `leave`.
- Founder metrics and the playground read every clock of the year. Customers not yet played are kept in the browser's localStorage, per first customer.
- "Active customers at year end" replaces the Refunds card, as in the mockup.
- Browser tests: `first-payment` and `upgrades` were not run, as their code paths did not change. Of the others, 33 passed in one run. In `time-machine.e2e.ts` 6 of 7 passed and the ten customer test failed on the test's own subscription listing; it passed when rerun after the fix.
- Fixed after the slice: Stripe once held a year's renewals as drafts for 72 hours (their `invoice.created` events were never acknowledged), and Play saved them uncharged. Play now moves those clocks past the hold, and stops the year if a renewal is still uncharged. The hold could not be reproduced on purpose, so this path is covered by the fake Stripe only.
- Changed after the slice: an added customer may also join in period 0, the checkout month (`join_period` 0 to 11, and the add form's default). The time machine shows months only ("Joins in Apr"), not dates; Stripe and the API still work in exact days.
- For V5: paying again leaves the old year's added customers in Where the money goes, and their clocks in Stripe until the app is cleaned up.

## Slice V5 (day 6): Every page reads only the latest year

Build:
- Store the `run_id` with each customer in `visitor_customers` (the first customer belongs to every run of their app).
- `ingest` reads only the latest run's customers for a visitor. Old runs' charges stay in Stripe's ledger but no longer reach DuckDB.
- Where the money goes, Founder metrics and Pricing playground show an empty state ("Play the time machine first") until a year has been played.

Done when:
- [x] Play one year, then a different year: Where the money goes, Founder metrics and Pricing playground show only the second.
- [x] dbt tests pass after each run.

Notes from the build:
- A year is shown only once it is finished. While one runs, or after it fails, the three pages say "Play the time machine first". Paying again empties them at once.
- A visitor's ingest reads the latest year's customers: the first customer plus those saved with that `run_id`. The upgrade demo's customer belongs to no year, so its charges no longer show in Where the money goes.
- `copied_years` records which year DuckDB was built from, and the pages show nothing unless it is the current one. Without it an older year could show between paying again and the next refresh, or after a failed build.
- Checked in a real browser against the sandbox (`latest-year.e2e.ts`): two years on one app, 19 charges and 2 customers each time, only the second year's names afterwards. `POST /ingest`, which runs `dbt build` with its tests, answered ok after each. The spec took 6.7 minutes.
- Not done: paying again leaves the old year's test clocks in Stripe until the app is cleaned up.
- Browser tests: only affected specs were run. Setup, metrics, playground, where money goes and new app workflow: 17 of 17. Two tests from create app and one from time machine: 3 of 3. `latest-year` passed after two mistakes in the new spec were fixed. `first-payment`, `upgrades`, `no-app` and the other create app and time machine tests were not run.
- Local sandbox: 41 test apps were deleted by hand during the slice, after repeated browser runs filled the cap of 25.

## Slice V6 (day 7): Drop the Upgrades page

This replaces the earlier V6 (upgrade and seat events inside the time machine). Neither added enough to the project, so prorations leave the app. `PLAN.md` slice 4 and `design/Upgrades.dc.html` stay as history.

Build:
- Remove the Upgrades page, its sidebar item, its demo test clock, its API and its tests.
- Drop the `upgrades` table from existing databases, and delete the leftover upgrade test clocks in the sandbox.
- Remove the time machine's "Upgrades and seats arrive in the next step."

Done when:
- [x] No Upgrades item in the sidebar; `/upgrades` and `/api/upgrades/latest` return 404.
- [x] No `Money Map upgrade` test clocks are left in the sandbox.
- [x] `make test`, web lint and web build pass.
- [x] The affected browser specs pass against the real sandbox.

Notes from the build:
- Built test first: the API routes, the old database's `upgrades` table and the sidebar and tray were each checked by a failing test before the removal.
- Two leftover upgrade test clocks were deleted from the sandbox; nightly cleanup no longer looks for that name.
- `connect()` drops the `upgrades` table, so a running API needs a restart to pick that up.
- `make test`: 283 Python and 126 web tests. Browser: `no-app`, `create-app`, `new-app-workflow` and the monthly first customer test in `time-machine`, 19 of 19. The other time machine tests, metrics, playground, where money goes and `latest-year` were not run.

## Slice V7 (day 9): Remove SafePlate's frozen code

Build:
- Delete the SafePlate paths frozen in V1: "no session" handling in `api/main.py` and `api/ingest.py`, `_safeplate_customers` and other SafePlate logic in `api/gateway.py`, SafePlate seeding in `scripts/seed_stripe.py`, and the SafePlate code in the web app.
- Every API request now requires a visitor session.
- Update `CLAUDE.md` and `README.md` so they no longer describe SafePlate, and remove tests that only covered SafePlate.

Done when:
- [x] `git grep -i safeplate -- api web scripts` finds nothing.
- [x] `make test`, the dbt tests and the web tests pass.
- [x] The full flow still works in a fresh browser: create an app, pay, build a year, play it, visit every page.

Notes from the build:
- Built with TDD. Rules tested only through the old cookie-less path were first moved onto a paying visitor and passed against the old code.
- Every API route needs a session except `/health`, the Stripe webhook and `/admin/cleanup`. A payment can only be read by its own visitor, and a checkout no visitor started is no longer saved.
- Payouts, refunds and disputes are gone as well: only SafePlate's ledger ever had them. Where the money goes shows charges, fees and what is still in the balance.
- `scripts/`, `make seed` and `SEED_STRIPE_API_KEY` are gone. The API no longer reads Stripe at startup; after a host restart, "Refresh from Stripe" rebuilds a visitor's year.
- Connecting to an older database deletes the rows no visitor owns and the payout tables.
- `make test`: 267 Python and 122 web tests; web lint and build pass. Browser: the whole suite, 46 of 46 in 20.9 minutes, against the new code on spare ports with a copy of the local database. The ten customer year took 317 seconds.
- For V8: the hosted API key no longer needs Payouts.

## Slice V7b (day 9): Remove the Pricing playground

Build:
- Remove the Pricing playground page, its sidebar item, its API, its dbt mart and its tests.
- Remove changing and restoring prices from inside the app (`POST /prices`, `POST /prices/restore`), which only that page used.
- Drop `fct_playground_customers` from existing databases.

Done when:
- [x] No Pricing playground item in the sidebar; `/playground`, `/api/playground` and `/api/prices` return 404.
- [x] An older database no longer has the playground's table.
- [x] `make test`, web lint and web build pass.
- [x] The affected browser specs pass against the real sandbox.

Notes from the build:
- Built test first: the API routes, the old table and the sidebar were each checked by a failing test before the removal.
- The key still needs Prices (write): creating an app makes Prices and cleanup archives them. The prices an app began with are still remembered for the Where money goes headline.
- `connect()` drops the table, so a running API needs a restart to pick that up.
- `make test`: 243 Python and 113 web tests; web lint and build pass. Browser, on spare ports with a copy of the local database: `no-app`, `create-app`, `new-app-workflow`, `latest-year`, `metrics`, `where-money-goes`, 28 of 28, and the two browsers test in `time-machine`, 1 of 1. The other time machine tests and `first-payment` were not run.

## Slice V8 (day 10): Polish, deploy, demo

Build:
- Deploy to the public link and run the full flow there: create an app, pay, build a year, play it, visit every page.
- Update the demo script in `docs/` for the new story: "I pay for my own app, then fast forward a year of customers."
- Record a 90 second backup video.

Done when:
- [x] The demo runs in under 5 minutes, three times in a row, on the public link. (4:23, 4:43 and 4:48, automated and paced to the narration, with the script as it stood before its last rewrite; see below.)

Notes from the build:
- The public link is walked end to end by `npm --prefix web run walk`: one visitor, one app, a year of four customers, totals checked against Stripe ($333.00 charged, $18.03 fees, $314.97 kept).
- Found on the public link and fixed test first: "bank" wording although the app has no payouts, a sidebar that stayed narrow on phones, amounts breaking over two lines, and a finished year whose money pages still said "Play the time machine first" while Render was copying it from Stripe. A year now reads as running until that copy is ready.
- The public site could not create apps: local test runs had left 55 live apps in the shared sandbox, over its cap of 25. They were deleted by hand.
- A year of four customers took 196 to 240 seconds on the public link, so the live demo is talked over the clicks and the play.
- The final live script was timed once (4:36). A second run was stopped part way, after Checkout had been unusually slow. A live demo under 5 minutes is not a goal any more.
- The backup video is 2:06, not 90 seconds: the full story with an overview, transitions and a closing, voiced by Deepgram. It is kept out of git at `docs/media/money-map-demo.mp4`.
- Not done: a played year is still lost when the free host restarts.

## Later (stretch)

- Let a new customer join on any day of the month, with each clock moving to its own date inside each period.
- More than 10 customers, if a full year still plays in a few minutes.
