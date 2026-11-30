import { Suspense } from "react";

import { AppShell } from "@/components/app-shell";
import { PricingContent } from "@/components/pricing-content";

export default function PricingPage() {
  return (
    <AppShell>
      <Suspense
        fallback={
          <div role="status" className="rounded-card border border-border bg-card p-7 text-sm text-muted-foreground">
            Loading plans from Stripe…
          </div>
        }
      >
        <PricingContent />
      </Suspense>
    </AppShell>
  );
}
