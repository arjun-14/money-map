"use client";

import Link from "next/link";

import { useApp } from "@/components/use-app";

const cardClass = "flex min-w-0 flex-[1_1_380px] flex-col gap-4 rounded-[24px] border border-border bg-card p-[30px]";

function PlusIcon() {
  return (
    <div className="flex size-[52px] items-center justify-center rounded-[14px] bg-subtle">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 5v14" />
        <path d="M5 12h14" />
      </svg>
    </div>
  );
}

/** Welcome's second card: build an app, or, if this browser already has one, carry on with it or start over. */
export function CreateCard() {
  const app = useApp();

  if (app.status === "visitor") {
    return (
      <div className={cardClass} data-testid="continue-card">
        <PlusIcon />
        <div>
          <div className="text-[22px] font-extrabold tracking-[-0.02em]">Your app: {app.brand}</div>
          <div className="mt-1.5 text-[15px] leading-relaxed text-body">
            It is still in the sandbox. Carry on where you left off, or build a different one (the old one is replaced).
          </div>
        </div>
        <div className="mt-1 flex flex-wrap gap-3">
          <Link href="/pricing" className="rounded-xl bg-primary px-5 py-[13px] text-[15px] font-bold text-primary-foreground transition hover:brightness-110">
            Continue with {app.brand} →
          </Link>
          <Link href="/create" className="rounded-xl border border-border px-5 py-3 text-[15px] font-bold text-foreground transition hover:bg-subtle">
            Build a new app
          </Link>
        </div>
      </div>
    );
  }

  return (
    <Link href="/create" className={`card-interactive group ${cardClass}`}>
      <PlusIcon />
      <div>
        <div className="text-[22px] font-extrabold tracking-[-0.02em]">Create your own app</div>
        <div className="mt-1.5 text-[15px] leading-relaxed text-body">
          Name your idea and set a price. Money Map will create it in the sandbox and run every screen on it.
        </div>
      </div>
      <span className="mt-1 self-start rounded-xl border border-border px-5 py-3 text-[15px] font-bold text-foreground transition group-hover:bg-subtle">
        Build mine →
      </span>
    </Link>
  );
}
