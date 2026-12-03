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

This is the live version. The backup video tells a longer one, with an overview on the landing page first:

> Money Map shows a new founder where every dollar goes. You create a pretend software business on Stripe's sandbox, take your first payment, fast-forward a year of customers, and then follow the money. Let's build one.

and a longer ending:

> So that's Money Map: I created an app, took my first dollar, played a year in a few minutes, and followed every cent along the way. Now go build yours. Thanks for watching.

Say those two only if you have the time.

Talk **while** you click and while Stripe plays: the year alone takes 3 and a quarter to 3 and three quarter minutes, so there is no time to speak and then act. The times are the machine's; by hand you will be a little slower at paying and building, so rehearse once.

| Time | Do | Say |
| --- | --- | --- |
| 0:00 | Landing page, **Create your app**, **Fill with an example**, **Create TaskTide in the sandbox** | Say I've just built a little app called TaskTide, and nine dollars a month is my subscription fee. If you'd rather pay yearly, it's ninety. One click sets it up in Stripe, and now my app needs a customer. |
| 0:15 | **Subscribe monthly**. Email, card `4242 4242 4242 4242`, `12 / 34`, `123`, name `Priya Demo`, ZIP `94107`. Untick "Save my information" | I'll go first. This is the real Stripe checkout, but I'm using a test card, so I'm not actually paying anything. Let's see where that payment goes. |
| 0:30 | Success page | There's my first nine dollars. Stripe takes fifty-six cents, so I keep eight dollars and forty-four cents in my Stripe balance. That's one payment. But what does a whole year look like? |
| 0:40 | **Time machine**. Add Marco (Yearly, joins Mar), Lena (Monthly, May), Sam (Monthly, Jan). **Fails, then recovers** on Lena's Jul. **Leaves** on Sam's Aug | To find out, I open the time machine. One customer is a bit lonely, so I'll add three more. Marco pays for the whole year up front. Lena's card is going to bounce once. And Sam leaves in August. |
| 0:55 | **Play the year**, then point at the totals | Now the fun part. I press play, and Stripe fast-forwards the year using test clocks. Every month it sends the invoices and charges the cards, and when Lena's card bounces, it tries again. I'm not faking any of these numbers, they come straight from Stripe. A year later, I've charged three hundred and thirty-three dollars, and I've paid eighteen dollars and three cents in fees. So when did that money come in? |
| 4:30 | **Where money goes**, pick March | This page lets me follow it month by month. Here's March, when Marco's yearly payment lands and Stripe takes its fee. One month is interesting, but I also want to know if my business is healthy. |
| 4:40 | **Founder metrics** | That's what founder metrics tells me. I finish the year with twenty-five dollars and fifty cents in monthly recurring revenue, from three subscribers. That's Money Map. Thanks for watching. |

While the year plays there is time to spare. Some things to add:

- A test clock holds at most three customers, so each added customer gets their own.
- Marco pays $90 once, in March. The months after are already covered.
- Sam leaves after August's renewal, so nothing renews after it.
- At the end: $333.00 charged, $18.03 in fees, $314.97 kept, three customers still active.
- $25.50 of monthly recurring revenue is $9 and $9, plus Marco's $90 a year counted as $7.50 a month.

## If something goes wrong

- **The year stops part way:** press **Resume the year**. It carries on from where Stripe is.
- **A money page says "Play the time machine first" after a finished year:** press **Refresh from Stripe**.
- **Anything slower than a minute, or an error you cannot clear:** switch to the backup video and keep talking.

## Check it by machine

From `web/`, with the Mac kept awake (`caffeinate -i`):

- `npm run demo` runs this live version in a real browser, paced to the lines in [narration.json](../web/e2e/deployed/narration.json), and fails if it takes 5 minutes or hits an error.
- `npm run demo:voice` (needs `DEEPGRAM_API_KEY` in `.env`), then `RECORD=1 npm run demo`, then `npm run demo:video` makes `docs/media/money-map-demo.mp4`, about 2 minutes with a voice over.
- `npm run walk` checks the whole journey and compares the money with Stripe.
