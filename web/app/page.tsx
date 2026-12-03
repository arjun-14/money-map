import Link from "next/link";

import { FloatingDots } from "@/components/floating-dots";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";

export default function Welcome() {
  return (
    <div className="flex min-h-screen flex-col px-8 py-10">
      <FloatingDots />
      <div className="mx-auto flex w-full max-w-[980px] flex-1 flex-col gap-10">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <Logo size={32} wordmark />
          <div className="flex items-center gap-3">
            <span className="rounded-full border border-border bg-card px-3.5 py-[7px] text-[13px] font-semibold text-body">
              Stripe sandbox · no sign up
            </span>
            <ThemeToggle />
          </div>
        </header>

        <div className="flex flex-1 flex-col items-center justify-center gap-3.5 pb-20 text-center">
          {/* Page-coloured and soft-edged, so the floating dots fade out before they reach the text. */}
          <div className="flex flex-col items-center gap-3.5 rounded-[40px] bg-background shadow-[0_0_32px_32px_var(--background)]">
            <h1 className="max-w-[760px] text-[52px] font-extrabold leading-[1.08] tracking-[-0.04em]">
              Follow every dollar from your customer to your bank
            </h1>
            <p className="max-w-[620px] text-lg leading-relaxed text-body">
              Create your own pretend SaaS on a real Stripe sandbox. Subscribe, fast forward a year, and see exactly
              where the money goes.
            </p>
          </div>
          <Link
            href="/create"
            className="mt-4 rounded-xl bg-primary px-7 py-[15px] text-base font-bold text-primary-foreground transition hover:brightness-110"
          >
            Create your app
          </Link>
        </div>
      </div>
    </div>
  );
}
