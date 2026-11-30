import Link from "next/link";
import { Suspense } from "react";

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
          <Link
            href="/pricing"
            className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 rounded-[24px] border-2 border-primary bg-card p-[30px] shadow-[0_8px_24px_rgba(79,70,229,0.10)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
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
            <span className="mt-1 self-start rounded-xl bg-primary px-5 py-[13px] text-[15px] font-bold text-primary-foreground">
              Start the tour →
            </span>
          </Link>

          <div
            aria-disabled="true"
            className="flex min-w-0 flex-[1_1_380px] flex-col gap-4 rounded-[24px] border border-border bg-card p-[30px]"
          >
            <div className="flex items-center justify-between">
              <div className="flex size-[52px] items-center justify-center rounded-[14px] bg-subtle">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              </div>
              <span className="rounded-full bg-subtle px-2.5 py-[5px] text-xs font-bold text-body">Coming soon</span>
            </div>
            <div>
              <div className="text-[22px] font-extrabold tracking-[-0.02em]">Create your own app</div>
              <div className="mt-1.5 text-[15px] leading-relaxed text-body">
                Name your idea and set a price. Money Map will create it in the sandbox and run every screen on it.
              </div>
            </div>
            <span className="mt-1 self-start rounded-xl border border-border px-5 py-3 text-[15px] font-bold text-muted-foreground">
              Build mine →
            </span>
          </div>
        </div>

        <p className="text-center text-[13px] leading-relaxed text-muted-foreground">
          A learning tool built by a new Stripe user. Not affiliated with Stripe. No real money moves.
        </p>
      </div>
    </div>
  );
}
