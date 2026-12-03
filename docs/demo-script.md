# Demo script: "I pay for my own app, then fast forward a year of customers"

Under 5 minutes on https://money-map-two-zeta.vercel.app. Everything runs on a Stripe sandbox: no real money moves.

## Before you start

- Wake the API about a minute early: open `/api/health` and wait for `{"ok":true}`. The free host sleeps when idle.
- Open a **new private window**. Each visitor may make 3 apps a day and play 3 years an hour.
- The sandbox holds 25 live apps on the public site, local test apps included. If creating answers "The sandbox is full", delete old test apps first.
- Do not push to GitHub during a demo: the redeploy wipes the host's database. Do not leave the site idle for 15 minutes mid demo, for the same reason.
- Keep the laptop plugged in and awake.
- Have the backup video open in another tab.

## The demo

Talk **while** you click and while Stripe plays: the year alone takes about 3 and a quarter minutes, so there is no time to speak and then act.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Landing page, **Create your app**, **Fill with an example**, **Create TaskTide in the sandbox** | This is Money Map. I pay for my own app, then fast forward a year of customers. That one click made a real Product and two Prices in Stripe: $9 a month and $90 a year. |
| 0:20 | **Subscribe monthly**. Email, card `4242 4242 4242 4242`, `12 / 34`, `123`, name `Priya Demo`, ZIP `94107`. Untick "Save my information" | Now I am the first customer. This is real Stripe Checkout with a test card. Stripe tells the app with a webhook and sends me back. |
| 0:50 | Success page | Of $9, Stripe keeps 56 cents and $8.44 waits in my balance. This customer lives on a test clock, a pretend "now" I can move forward. |
| 1:05 | **Time machine**. Add Marco (Yearly, joins Mar), Lena (Monthly, May), Sam (Monthly, Jan). **Fails, then recovers** on Lena's Jul. **Leaves** on Sam's Aug | Three more customers, each joining in a different month. One pays yearly, one has a card that fails and recovers, one leaves. |
| 1:30 | **Play the year** | Stripe moves every test clock forward one billing period at a time. It raises each invoice, charges the card and retries the declined one. (Fill the wait: a test clock holds at most three customers, so each added customer gets their own; Lena's retry is Stripe's own; the app never makes up an invoice.) |
| 4:30 | Point at the totals | $333.00 charged, $18.03 in fees, $314.97 kept, three customers still active. |
| 4:35 | **Where money goes**, pick March | In March the yearly payment arrives: $108 charged, and the fees taken out of it. |
| 4:45 | **Founder metrics** | $25.50 of monthly recurring revenue from three subscribers: $9 and $9, plus Marco's $90 a year counted as $7.50 a month. |

## If something goes wrong

- **The year stops part way:** press **Resume the year**. It carries on from where Stripe is.
- **A money page says "Play the time machine first" after a finished year:** press **Refresh from Stripe**.
- **Anything slower than a minute, or an error you cannot clear:** switch to the backup video and keep talking.

## Check it by machine

From `web/`, with the Mac kept awake (`caffeinate -i`):

- `npm run demo` runs this demo in a real browser, paced to the lines in [narration.json](../web/e2e/deployed/narration.json), and fails if it takes 5 minutes or hits an error.
- `RECORD=1 npm run demo` then `npm run demo:video` makes `docs/media/money-map-demo.mp4`, about 90 seconds with a voice over.
- `npm run walk` checks the whole journey and compares the money with Stripe.
