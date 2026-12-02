# Deploy Money Map (Vercel web + Render API)

All of this is a Stripe **sandbox**. No real money moves. Keys go into the hosts' dashboards, never into the repo.

Order matters because the pieces need each other's URLs: Render first, then Vercel, then connect them, then the Stripe webhook.

## 0. Before you start

1. **Give your API key two more permissions.** Stripe Dashboard (sandbox) > Developers > API keys > your `money-map-api` restricted key > edit. Set **Products: Read** and **Prices: Read** (it already has Checkout Sessions write and the payment reads). The pricing page needs these. Without them `/plans` returns a permission error.
   Subscribing on a visitor's app also needs **Test clocks: write** and **Customers: write**: the customer is put on a test clock before Checkout. [.env.example](../.env.example) lists everything the key uses.
2. **Optional but better: make a second restricted key for the host** (for example `money-map-api-render`) with the same permissions, so you can revoke the hosted one without touching your laptop's.
3. **Put the code on GitHub.** Vercel and Render both deploy from a Git repo. Private is fine. (`gh repo create money-map --private --source . --push` does it in one command.)

## 1. Render (the API)

1. Render dashboard > **New > Blueprint** > pick the repo. It reads `render.yaml` and proposes the `money-map-api` web service on the **Free** plan.
2. When it asks for the secret values, enter:
   - `STRIPE_API_KEY`: the restricted key from step 0.
   - `STRIPE_WEBHOOK_SECRET`: type `whsec_placeholder` for now (you get the real one in step 4).
   - `WEB_URL`: type `https://placeholder.invalid` for now (real value in step 3).
3. Deploy. When it is live, open `https://<your-service>.onrender.com/health`. You should see `{"ok":true}`.
4. Note the URL. Free services sleep after about 15 minutes idle and take about a minute to wake. That is expected.

## 2. Vercel (the web app)

1. Vercel > **Add New > Project** > import the same repo.
2. Set **Root Directory** to `web`. The framework is detected as Next.js.
3. Add an environment variable `API_URL` = your Render URL (no trailing slash).
4. Deploy and note the **production domain** (Project > Settings > Domains, for example `https://money-map-two-zeta.vercel.app`). Do not use the long per-deployment URL (`money-<hash>-<team>.vercel.app`): those sit behind Vercel Authentication by default, so anyone without your login is redirected to a sign-in page.

## 3. Tell the API where the web app lives

Render > `money-map-api` > Environment > set `WEB_URL` to the Vercel URL (no trailing slash). Save. Render redeploys. This is where Stripe sends people after they pay.

## 4. Register the webhook in Stripe

1. Stripe Dashboard (sandbox) > Developers > **Webhooks** > **Add endpoint**.
2. Endpoint URL: `https://<your-service>.onrender.com/webhooks/stripe`
3. Events: select **checkout.session.completed**.
4. Create it, then **reveal the signing secret** (`whsec_...`). This one is different from the secret `stripe listen` prints locally. Each endpoint has its own.
5. Render > Environment > set `STRIPE_WEBHOOK_SECRET` to that value. Save (it redeploys).

## 5. Check it works with nothing running locally

Stop `make dev`, then from the repo:

```
cd web
WEB_URL=https://<your-app>.vercel.app API_HEALTH_URL=https://<your-service>.onrender.com/health npx playwright test
```

The test wakes the API first, then pays monthly and yearly with the 4242 test card.

To confirm Stripe reached the webhook: Stripe Dashboard > Developers > Webhooks > your endpoint > recent deliveries should show `200` for `checkout.session.completed`.

## If something goes wrong

- **Pricing page says "Plans are unavailable"**: the Render API is asleep (wait a minute and reload), `API_URL` is wrong on Vercel, or the key is missing Products/Prices read.
- **Subscribe works but the success page can't find the payment**: check `WEB_URL` on Render, then the webhook deliveries in Stripe. The success page also re-reads from Stripe if the webhook is late, so this usually means the key lacks a read permission.
- **Webhook deliveries show 400**: the signing secret on Render does not match that endpoint's secret.

## Where the money goes (slice 5)

- **Key permissions.** The API key needs **Balance transaction sources: Read**, **Payouts: Read** (Balance transactions are read through those). The seed key needs **PaymentIntents**, **Refunds** and **Payouts**, each with **Write and Read** (the seed looks objects up first so a re-run changes nothing), to create the refund, the dispute and the payout (`make seed`).
- **A test bank account.** A new sandbox has no bank account, so Stripe refuses payouts ("you don't have any external accounts in that currency"). Dashboard (sandbox) > Settings > Business > Bank accounts and currencies > Add bank account. Use routing number `110000000` and account number `000123456789`. Then run `make seed` again to create the payout (the payout needs available balance: the seed's charges use the card that makes money available at once).
- **Nothing to persist.** The Render free plan wipes DuckDB on restart. On startup the API re-reads balance transactions and payouts from Stripe and rebuilds the dbt models (a few seconds, in the background). The "Refresh from Stripe" button does the same on demand.
