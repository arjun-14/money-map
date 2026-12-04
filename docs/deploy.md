# Deploy Money Map (Vercel web + Render API)

All of this is a Stripe **sandbox**. No real money moves. Keys go into the hosts' dashboards, never into the repo.

Order matters because the pieces need each other's URLs: Render first, then Vercel, then connect them, then the Stripe webhook.

## 0. Before you start

1. **Check your API key's permissions.** The host uses the same restricted key as your laptop. [.env.example](../.env.example) lists everything it needs; if the app works locally against the sandbox, the key is ready.
2. **Put the code on GitHub.** Vercel and Render both deploy from a Git repo. Private is fine. (`gh repo create money-map --private --source . --push` does it in one command.)

## 1. Render (the API)

1. Render dashboard > **New > Blueprint** > pick the repo. It reads `render.yaml` and proposes the `money-map-api` web service on the **Free** plan.
2. When it asks for the secret values, enter:
   - `STRIPE_API_KEY`: your restricted key.
   - `STRIPE_WEBHOOK_SECRET`: type `whsec_placeholder` for now (you get the real one in step 4).
   - `WEB_URL`: type `https://placeholder.invalid` for now (real value in step 3).
3. Deploy. When it is live, open `https://<your-service>.onrender.com/health`. You should see `{"ok":true}`.
4. Note the URL. Free services sleep after about 15 minutes idle and take about a minute to wake. That is expected.

## 2. Vercel (the web app)

1. Vercel > **Add New > Project** > import the same repo.
2. Set **Root Directory** to `web`. The framework is detected as Next.js.
3. Add an environment variable `API_URL` = your Render URL (no trailing slash).
4. Deploy and note the **production domain** (Project > Settings > Domains, for example `https://moneymap.arjunadukathil.com`). Do not use the long per-deployment URL (`money-<hash>-<team>.vercel.app`): those sit behind Vercel Authentication by default, so anyone without your login is redirected to a sign-in page.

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
npm run walk
```

The walk wakes the API, then does what a visitor does in a real browser: creates an app, pays with the 4242 test card, plays a year and follows the money, checking the totals against Stripe (it needs the Stripe CLI logged in to the same sandbox). Walk another address with `WEB_URL=https://<your-app>.vercel.app npm run walk`. Each walk makes a real app in the sandbox.

To confirm Stripe reached the webhook: Stripe Dashboard > Developers > Webhooks > your endpoint > recent deliveries should show `200` for `checkout.session.completed`.

## If something goes wrong

- **Pricing page says "Plans are unavailable"**: the Render API is asleep (wait a minute and reload), `API_URL` is wrong on Vercel, or the key is missing Products/Prices access.
- **"The API's Stripe key cannot create apps"**: give the key **Products: Write** and **Prices: Write**.
- **Subscribe works but the success page can't find the payment**: check `WEB_URL` on Render, then the webhook deliveries in Stripe. The success page also re-reads from Stripe if the webhook is late, so this usually means the key lacks a read permission.
- **Webhook deliveries show 400**: the signing secret on Render does not match that endpoint's secret.

## Where the money goes

- **Key permissions.** The API key needs **Balance transaction sources: Read**.
- **A restart loses the year.** The Render free plan wipes DuckDB when it restarts or sleeps. The payment can be read again from Stripe by reopening its success page, but a played year is not brought back: subscribe again and play a new one.
- **"The sandbox is full"**: the host allows 25 live apps (`MAX_LIVE_APPS`), counted across the whole sandbox, so apps made by local browser tests count too. They are deleted after 24 hours.

## Visit counts

Vercel Web Analytics counts page views once it is enabled on the project (**Analytics > Enable**, then deploy). Automated browsers are never counted. To leave your own browser out, open any page with `?count=off`; `?count=on` counts it again. The choice is kept per browser and per address.
