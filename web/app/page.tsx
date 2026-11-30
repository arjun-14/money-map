import { AppShell } from "@/components/app-shell";
import { SubscribeButton } from "@/components/subscribe-button";
import { WhatStripeIsDoing } from "@/components/what-stripe-is-doing";

export default function Home() {
  return (
    <AppShell>
      <div>
        <div className="text-[13px] font-semibold text-muted-foreground">SafePlate · your first dollar</div>
        <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Charge for SafePlate</h1>
      </div>

      <div className="flex flex-wrap gap-5">
        <section className="min-w-0 flex-[1_1_400px] rounded-card border border-border bg-card p-7 shadow-sm">
          <h2 className="text-sm font-bold">SafePlate Pro</h2>
          <p className="mt-2 max-w-md text-sm leading-relaxed text-body">
            SafePlate reads a restaurant menu and flags the allergens in every dish. Subscribe with a
            Stripe test card and follow your first dollar from the customer to the bank.
          </p>
          <div className="mt-5 flex items-baseline gap-1.5">
            <span className="font-mono text-[44px] tracking-[-0.02em]">$9</span>
            <span className="text-sm text-muted-foreground">per month</span>
          </div>
          <SubscribeButton />
          <p className="mt-4 text-[13px] text-muted-foreground">
            Test card: <span className="font-mono">4242 4242 4242 4242</span>, any future date, any CVC.
          </p>
        </section>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <WhatStripeIsDoing
            items={[
              { name: "Product", text: "is what you sell. SafePlate Pro is one Product." },
              { name: "Price", text: "is how much and how often: $9.00 every month." },
              {
                name: "Checkout Session",
                text: "sends the customer to a payment page Stripe hosts, so card numbers never touch your server.",
              },
            ]}
          />
        </div>
      </div>
    </AppShell>
  );
}
