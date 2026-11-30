# Money Map

Learning tool and portfolio prototype. A new SaaS founder runs a pretend SaaS (SafePlate) on a Stripe sandbox and follows every dollar from customer to bank. Full plan in `PLAN.md`. Read it before starting any task.

## How to work
- Build in vertical slices from `PLAN.md`, one slice at a time. Every slice reaches the screen.
- Before writing code for a slice, propose a short plan and wait for approval.
- The app must run end to end at the end of every slice. Never leave a layer half built.
- If a slice is too big, shrink the feature, never skip the screen.
- A slice is done only when its "Done when" checks pass. Run them and show the output, then commit.
- Do not build ahead: no code for later slices until asked.
- At the end of each slice, explain the Stripe concepts used in plain language, and draft 3 lines for `docs/learning-log.md` for me to edit. I am learning Stripe through this project.

## Repo layout
- `api/` FastAPI (Checkout Sessions, webhooks, data endpoints)
- `scripts/` seed scripts (products, prices, test clocks)
- `dbt/` dbt project (DuckDB adapter), added in slice 5
- `web/` Next.js app (Tailwind, shadcn/ui)
- `docs/` learning log, demo script

## Rules
- Stripe sandbox only. Keys from `.env`; never hardcode or commit keys. Use restricted keys with the minimum permissions each part needs.
- Verify webhook signatures on the raw body and handle duplicate or out of order events.
- Money is stored as integers in minor units with a currency column; convert only for display.
- Seed data must be deterministic.
- Original branding for Money Map and SafePlate: no Stripe logo, colors or wordmark. Never present it as official Stripe material.

## Design reference
`design/` holds the approved mockups, one file per screen (Welcome, Paper = Your first dollar, PaperDark, TimeMachine, MoneyFlow, Metrics, Playground, CreateApp, Logos). They are written in a design canvas format: read them for exact layout, spacing, colors, copy and numbers, then rebuild each screen as real Next.js + Tailwind + shadcn/ui components. Do not copy their `<x-dc>`, `support.js` or `DCLogic` code into the app. Each slice builds only the screens it needs; where a mockup and this file disagree, ask.

## Visual style ("Paper", chosen from mockups)
Calm, light fintech look inspired by Wise and Mercury. Match it on every screen.
- Layout: white left sidebar (240px) with nav; content max width 960px; white cards with 1px #E5E7EB border, radius 20px, generous padding.
- Colors: background #F6F7F9, cards #FFFFFF, text #0F172A, muted #64748B, accent indigo #4F46E5 (light tint #EEF2FF, mid #A5B4FC). Fees orange #F97316 / #C2410C, refunds pink #EC4899, success #047857 on #ECFDF5, failure #B91C1C on #FEF2F2. One dark card (#0F172A) per screen for the key number.
- Light and dark mode: define every color as a CSS variable (Tailwind theme tokens) so both modes share one set of components. Default to the visitor's system setting (`prefers-color-scheme`), with a sun/moon toggle in the header that remembers the choice in localStorage. Dark values: background #0B0F19, cards and sidebar #151B2B, borders #232B3E, text #E7EAF3, muted #94A3B8, accent text #818CF8 (indigo #4F46E5 is too dark to read on dark backgrounds), active nav #1E2340 with #A5B4FC text, key number card #4338CA, fees #FDBA74, success #6EE7B7 on #0F2A22, buttons #818CF8 with dark text. Logo on dark: route and coin #A5B4FC, start dot white. Check text contrast (4.5:1) in both modes.
- Type: Manrope (400 to 800) for text, DM Mono for every money amount and Stripe object name. Page titles 32px, weight 800, tight letter spacing.
- Every screen has a "What Stripe is doing" card explaining the Stripe objects on it in plain sentences, with object names in DM Mono indigo.
- Show money as steps (a vertical timeline for one payment) and as flows (a Sankey chart for a period).
- Logo: the "M route", an inline SVG (viewBox 0 0 64 64): path `M10 50 L10 16 L32 38 L54 16 L54 50` stroked #4F46E5 with round caps and joins, a #0F172A start dot at (10,50), and an indigo coin at (54,50) with a white center. Stroke thickens as size shrinks (about 5.5 at 240px, 7 at 30px, 10 at 16px); at 16px (favicon) drop the start dot and the coin's white center. On dark backgrounds use #A5B4FC for the route and white for the start dot. Wordmark "Money Map" in Manrope 800. Make it a reusable `Logo` component.
- Motion: animate only real changes (payment arriving, clock advancing, numbers updating). Accessible contrast, real buttons and links.

## Commands
- `make seed` create products, prices and test clock customers
- `make dev` run API, webhook listener and web app locally
- `make test` Python tests (and dbt tests from slice 5)
