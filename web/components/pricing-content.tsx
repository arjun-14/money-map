import { cookies } from "next/headers";
import Link from "next/link";

import { LastPaymentBanner } from "@/components/last-payment-banner";
import { SubscribeButton } from "@/components/subscribe-button";
import { PlansError, getPlans } from "@/lib/api";
import { brandName, sessionFromCookie } from "@/lib/create-app";
import { formatMoney } from "@/lib/money";
import { perInterval, yearlySavings, type Plan } from "@/lib/plans";

function PlanCard({
  name,
  price,
  per,
  badge,
  features,
  children,
  highlighted = false,
}: {
  name: string;
  price: string;
  per: string;
  badge?: string;
  features: string[];
  children: React.ReactNode;
  highlighted?: boolean;
}) {
  return (
    <section
      className={`card-interactive relative flex min-w-0 flex-[1_1_220px] flex-col gap-4 rounded-card bg-card p-6 ${
        highlighted ? "border-2 border-primary shadow-[0_8px_24px_rgba(79,70,229,0.10)]" : "border border-border shadow-sm"
      }`}
    >
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h2 className="text-sm font-bold">{name}</h2>
        {badge && (
          <span className="rounded-full bg-accent-tint px-2.5 py-1 text-xs font-bold text-accent-tint-text">
            {badge}
          </span>
        )}
      </div>
      <div className="flex items-baseline gap-1.5">
        <span className="font-mono text-[40px] tracking-[-0.02em]">{price}</span>
        <span className="text-sm text-muted-foreground">{per}</span>
      </div>
      <ul className="flex flex-col gap-1.5 text-sm text-body">
        {features.map((f) => (
          <li key={f}>{f}</li>
        ))}
      </ul>
      <div className="mt-auto pt-2">{children}</div>
    </section>
  );
}

export async function PricingContent() {
  let catalog;
  try {
    // The visitor's session is read here, outside the cached getPlans, and passed in so it is part of the cache key.
    const session = sessionFromCookie((await cookies()).toString()) ?? undefined;
    catalog = await getPlans(session);
  } catch (e) {
    if (e instanceof PlansError && e.status === 404) {
      return (
        <div role="status" className="flex flex-col items-start gap-3 rounded-card border border-border bg-card p-7">
          <h1 className="text-[22px] font-extrabold tracking-[-0.02em]">Your app is gone</h1>
          <p className="text-sm text-body">Apps are deleted after 24 hours. Make a new one, or go back to SafePlate.</p>
          <Link href="/create" className="rounded-xl bg-primary px-5 py-3 text-sm font-bold text-primary-foreground">
            Create your own app
          </Link>
        </div>
      );
    }
    return (
      <div role="alert" className="rounded-card border border-border bg-failure-bg p-7 text-sm font-semibold text-failure">
        Plans are unavailable right now: {e instanceof Error ? e.message : "unknown error"}
      </div>
    );
  }

  const monthly = catalog.plans.find((p: Plan) => p.interval === "month");
  const yearly = catalog.plans.find((p: Plan) => p.interval === "year");
  const savings = monthly && yearly ? yearlySavings(monthly.amount, yearly.amount) : null;
  const money = (p: Plan) => formatMoney(p.amount, p.currency);

  return (
    <>
      <div>
        <div className="text-[13px] font-semibold text-muted-foreground">
          {brandName(catalog.product.name)} · your first dollar
        </div>
        <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Choose a plan</h1>
      </div>

      <LastPaymentBanner />

      <div className="flex flex-wrap gap-5">
        {monthly && (
          <PlanCard
            name="Pro monthly"
            price={money(monthly)}
            per={perInterval("month")}
            features={
              catalog.product.name === "SafePlate Pro" ? ["Unlimited menu scans", "Allergen alerts"] : ["Full access", "Cancel any time"]
            }
          >
            <SubscribeButton priceId={monthly.price_id} label="Subscribe monthly" />
          </PlanCard>
        )}
        {yearly && (
          <PlanCard
            highlighted
            name="Pro yearly"
            price={money(yearly)}
            per={perInterval("year")}
            badge={savings && savings.monthsFree > 0 ? `Best value · ${savings.monthsFree} months free` : "Best value"}
            features={[
              "Everything in monthly",
              savings && savings.savedCents > 0
                ? `Save ${formatMoney(savings.savedCents, yearly.currency)} a year`
                : "Billed once a year",
            ]}
          >
            <SubscribeButton priceId={yearly.price_id} label="Subscribe yearly" highlighted />
          </PlanCard>
        )}
      </div>

      <div className="rounded-xl border border-border bg-subtle px-5 py-4 text-sm leading-relaxed text-body">
        <span className="font-bold text-foreground">This is a test, no real money moves.</span> On the next page, pay
        with Stripe&apos;s test card <span className="font-mono text-foreground">4242 4242 4242 4242</span>, any future
        expiry date (like <span className="font-mono text-foreground">12/34</span>) and any 3 digit security code
        (like <span className="font-mono text-foreground">123</span>). Use any name and email.
      </div>
    </>
  );
}
