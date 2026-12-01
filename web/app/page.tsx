import { Suspense } from "react";

import { CreateCard } from "@/components/create-card";
import { ExploreLink } from "@/components/explore-link";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { WelcomeChips } from "@/components/welcome-chips";

export default function Welcome() {
  return (
    <div className="min-h-screen px-8 pb-14 pt-10">
      <div className="mx-auto flex max-w-[980px] flex-col gap-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <Logo size={32} wordmark />
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-border bg-card px-3.5 py-[7px] text-[13px] font-semibold text-body">
              Stripe sandbox · no sign up
            </span>
            <ThemeToggle />
          </div>
        </header>

        <div className="flex flex-col items-center gap-3.5 pt-6 text-center">
          <h1 className="max-w-[760px] text-[52px] font-extrabold leading-[1.08] tracking-[-0.04em]">
            Follow every dollar from your customer to your bank
          </h1>
          <p className="max-w-[620px] text-lg leading-relaxed text-body">
            Money Map runs a pretend SaaS on a real Stripe sandbox. Subscribe, fast forward a year, and see exactly
            where the money goes.
          </p>
        </div>

        <div className="flex flex-wrap gap-5">
          <ExploreLink
            className="card-interactive group flex min-w-0 flex-[1_1_380px] flex-col gap-4 rounded-[24px] border-2 border-primary bg-card p-[30px] shadow-[0_8px_24px_rgba(79,70,229,0.10)]"
          >
            <span className="self-start rounded-full bg-accent-tint px-2.5 py-[5px] text-xs font-bold text-accent-tint-text">
              Ready in one click
            </span>
            <div>
              <div className="text-[22px] font-extrabold tracking-[-0.02em]">Explore SafePlate</div>
              <div className="mt-1.5 text-[15px] leading-relaxed text-body">
                An allergen scanner app on a real Stripe sandbox. Pick a plan, pay with a test card, and follow your
                first dollar.
              </div>
            </div>
            <Suspense fallback={null}>
              <WelcomeChips />
            </Suspense>
            <span className="mt-1 self-start rounded-xl bg-primary px-5 py-[13px] text-[15px] font-bold text-primary-foreground transition group-hover:brightness-110">
              Start the tour →
            </span>
          </ExploreLink>

          <CreateCard />
        </div>
      </div>
    </div>
  );
}
