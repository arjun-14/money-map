import { SubscribeButton } from "@/components/subscribe-button";
import { WhatStripeIsDoing } from "@/components/what-stripe-is-doing";
import { getPlans } from "@/lib/api";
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
      className={`flex min-w-0 flex-[1_1_220px] flex-col gap-4 rounded-card bg-card p-6 ${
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
    catalog = await getPlans();
  } catch (e) {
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
        <div className="text-[13px] font-semibold text-muted-foreground">SafePlate · your first dollar</div>
        <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Choose a plan</h1>
        {catalog.product.description && (
          <p className="mt-2 max-w-xl text-sm text-body">
            {catalog.product.name}: {catalog.product.description} Pick a plan and pay with a Stripe test card to follow
            your first dollar.
          </p>
        )}
      </div>

      <div className="flex flex-wrap gap-5">
        <PlanCard name="Free" price="$0" per="forever" features={["5 menu scans a month", "Community support"]}>
          <p className="text-[13px] text-muted-foreground">No payment, so there is nothing for Stripe to follow.</p>
        </PlanCard>
        {monthly && (
          <PlanCard
            name={`${catalog.product.name.replace(/^SafePlate /, "")} monthly`}
            price={money(monthly)}
            per={perInterval("month")}
            features={["Unlimited menu scans", "Allergen alerts"]}
          >
            <SubscribeButton priceId={monthly.price_id} label="Subscribe monthly" />
          </PlanCard>
        )}
        {yearly && (
          <PlanCard
            highlighted
            name={`${catalog.product.name.replace(/^SafePlate /, "")} yearly`}
            price={money(yearly)}
            per={perInterval("year")}
            badge={savings && savings.monthsFree > 0 ? `${savings.monthsFree} months free` : undefined}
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

      <WhatStripeIsDoing
        items={[
          { name: "Product", text: `${catalog.product.name} is the one thing you sell.` },
          {
            name: "Price",
            text: "is how it is sold. Monthly and yearly are two Prices on the same Product. A Price cannot be edited, so changing $9 means adding a new Price and archiving the old one.",
          },
          {
            name: "Webhook endpoint",
            text: "is a web address Stripe calls when a payment succeeds. Each endpoint has its own signing secret, which is how we know the call is really from Stripe.",
          },
        ]}
      />
    </>
  );
}
