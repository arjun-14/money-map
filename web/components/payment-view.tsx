"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { useApp } from "@/components/use-app";
import { formatMoney, keepRate } from "@/lib/money";
import { shortDate, shortDateUtc, type Payment } from "@/lib/payment";
import { sessionFromCookie } from "@/lib/create-app";
import { saveLastPayment } from "@/lib/last-payment";

type State =
  | { kind: "waiting" }
  | { kind: "ready"; payment: Payment }
  | { kind: "missing" };

const MAX_TRIES = 20; // the webhook usually lands within a second or two

function usePayment(sessionId: string | null): State {
  const [state, setState] = useState<State>({ kind: "waiting" });

  useEffect(() => {
    if (!sessionId) return;
    let cancelled = false;
    let tries = 0;
    async function poll() {
      tries += 1;
      const res = await fetch(`/api/payments/by-session/${encodeURIComponent(sessionId!)}`);
      if (cancelled) return;
      if (res.ok) return setState({ kind: "ready", payment: await res.json() });
      if (tries >= MAX_TRIES) return setState({ kind: "missing" });
      setTimeout(poll, 1000);
    }
    poll().catch(() => !cancelled && setState({ kind: "missing" }));
    return () => {
      cancelled = true;
    };
  }, [sessionId]);

  useEffect(() => {
    if (state.kind === "ready" && state.payment.interval) {
      const { session_id, interval, gross, currency } = state.payment;
      saveLastPayment({ sessionId: session_id, interval, gross, currency, app: sessionFromCookie(document.cookie) ?? "" });
    }
  }, [state]);

  return sessionId ? state : { kind: "missing" };
}

const FEE_RATE_TEXT = "Stripe's card fee: 2.9% + 30¢";

function Step({
  dot,
  last,
  title,
  sub,
  amount,
  amountClass = "text-[17px]",
  titleClass = "font-semibold",
}: {
  dot: string;
  last?: boolean;
  title: string;
  sub: string;
  amount: string;
  amountClass?: string;
  titleClass?: string;
}) {
  return (
    <li className="flex items-start gap-4">
      <div className="flex flex-col items-center">
        <div className="size-3.5 rounded-full" style={{ background: dot }} />
        {!last && <div className="h-[46px] w-0.5 bg-timeline" />}
      </div>
      <div className="flex flex-1 justify-between gap-3">
        <div>
          <div className={titleClass}>{title}</div>
          <div className="text-[13px] text-muted-foreground">{sub}</div>
        </div>
        <div className={`font-mono ${amountClass}`}>{amount}</div>
      </div>
    </li>
  );
}

export function PaymentView({ sessionId }: { sessionId: string | null }) {
  const state = usePayment(sessionId);
  const app = useApp();

  if (state.kind === "waiting") {
    return (
      <div role="status" className="rounded-card border border-border bg-card p-7 text-sm text-muted-foreground">
        Confirming your payment with Stripe…
      </div>
    );
  }
  if (state.kind === "missing") {
    return (
      <div role="alert" className="rounded-card border border-border bg-failure-bg p-7 text-sm font-semibold text-failure">
        We could not find that payment yet. Check that the webhook listener is running, then refresh.
      </div>
    );
  }

  const p = state.payment;
  const money = (c: number) => formatMoney(c, p.currency);
  const name = p.customer_name ?? "A customer";
  const card = p.card_brand
    ? `${p.card_brand[0].toUpperCase()}${p.card_brand.slice(1)} ending ${p.card_last4}`
    : "Card";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">{app.brand} · first payment</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">
            {name} just subscribed to {app.brand === "SafePlate" ? "SafePlate Pro" : app.brand}
          </h1>
        </div>
        <span className="rounded-full bg-success-bg px-3 py-1.5 text-[13px] font-semibold text-success">
          Payment succeeded
        </span>
      </div>

      <div className="flex flex-wrap gap-5">
        <section className="min-w-0 flex-[1_1_400px] rounded-card border border-border bg-card p-7 shadow-sm">
          <h2 className="mb-[18px] text-sm font-bold">Follow the {money(p.gross)}</h2>
          <ol className="flex flex-col">
            <Step dot="var(--accent-text)" title={`${name} pays`} sub={`${card} · ${shortDate(p.paid_at)}`} amount={money(p.gross)} />
            <Step
              dot="var(--fee)"
              title="Stripe keeps its fee"
              sub={`${FEE_RATE_TEXT} on ${money(p.gross)}`}
              amount={money(-p.fee)}
              amountClass="text-[17px] text-fee-text"
            />
            <Step
              dot="var(--dot-neutral)"
              title="Waits in your Stripe balance"
              sub={`Available on ${shortDateUtc(p.available_on)}`}
              amount={money(p.net)}
            />
            <Step
              last
              dot="var(--dot-end)"
              title="Lands in your bank"
              sub={`Payout expected from ${shortDateUtc(p.available_on)}`}
              amount={money(p.net)}
              amountClass="text-[22px] font-medium"
              titleClass="font-bold"
            />
          </ol>
        </section>

        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <div className="rounded-card bg-key-card p-6 text-key-card-foreground">
            <div className="text-[13px] text-key-card-muted">You keep</div>
            <div className="mt-1 font-mono text-[44px] tracking-[-0.02em]">{keepRate(p.net, p.gross)}</div>
            <div className="mt-1 text-[13px] text-key-card-muted">of every {money(p.gross)} subscription</div>
          </div>
          <section className="flex flex-col gap-3 rounded-card border border-border bg-card p-6">
            <div>
              <div className="font-bold">Next: fast forward a year</div>
              <div className="text-sm text-muted-foreground">Take this customer through twelve billing periods, with a card that fails if you like.</div>
            </div>
            <Link
              href="/time-machine"
              className="block w-full rounded-xl bg-primary px-[18px] py-3 text-center text-sm font-semibold text-primary-foreground transition hover:brightness-110"
            >
              Open the time machine
            </Link>
          </section>
        </div>
      </div>
    </>
  );
}
