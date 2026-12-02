"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useApp } from "@/components/use-app";
import { formatMoney } from "@/lib/money";
import {
  LEAVE_SHARE,
  MONTHLY_RANGE,
  YEARLY_RANGE,
  compare,
  defaultYearly,
  type Column,
  type PlaygroundCustomer,
} from "@/lib/playground";

type Plan = { price_id: string; interval: "month" | "year"; amount: number; currency: string };

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {}
  return `Something went wrong (${res.status}).`;
}

const dollars = (cents: number) => formatMoney(cents, "usd").replace(/\.00$/, "");

function Rows({ column, currency, estimated, accent }: { column: Column; currency: string; estimated: boolean; accent: boolean }) {
  const customers = Number.isInteger(column.customers) ? String(column.customers) : column.customers.toFixed(2);
  return (
    <>
      <div className="flex justify-between border-b border-timeline pb-2.5 pt-3.5">
        <span>Customers</span>
        <span className="font-mono" data-testid="customers">{customers}</span>
      </div>
      <div className="flex justify-between border-b border-timeline py-2.5">
        <span>Charged</span>
        <span className="font-mono" data-testid="charged">{formatMoney(column.charged, currency)}</span>
      </div>
      <div className="flex justify-between border-b border-timeline py-2.5">
        <span>Stripe fees{estimated ? " (estimate)" : ""}</span>
        <span className="font-mono text-fee-text" data-testid="fees">{formatMoney(-column.fees, currency)}</span>
      </div>
      <div className="flex justify-between pt-3 text-lg font-extrabold">
        <span>You keep</span>
        <span className={`font-mono ${accent ? "text-accent-text" : ""}`} data-testid="keep">{formatMoney(column.keep, currency)}</span>
      </div>
    </>
  );
}

export function PlaygroundView() {
  const app = useApp();
  const [data, setData] = useState<{ currency: string; customers: PlaygroundCustomer[] } | null>(null);
  const [live, setLive] = useState<Plan[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [month, setMonth] = useState(12); // dollars
  const [year, setYear] = useState<number | null>(null); // null: follow the monthly price (two months free)
  const [leave, setLeave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetch("/api/playground", { cache: "no-store" }), fetch("/api/plans", { cache: "no-store" })])
      .then(async ([p, plans]) => {
        if (cancelled) return;
        if (!p.ok) throw new Error(await readError(p));
        setData(await p.json());
        if (plans.ok) setLive((await plans.json()).plans);
        setLoadFailed(false);
      })
      .catch((e) => {
        if (cancelled) return;
        setLoadFailed(true);
        setError(e instanceof Error ? e.message : "Could not reach the API.");
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const yearly = year ?? defaultYearly(month);
  const liveMonth = live.find((p) => p.interval === "month")?.amount;
  const liveYear = live.find((p) => p.interval === "year")?.amount;
  // "Restore" goes back to the prices the app began with: $9 and $90 for SafePlate, the visitor's own for their app.
  const atOriginal = !app.ready || liveMonth === app.original.month && (liveYear === (app.original.year ?? app.original.month * 10));

  const change = useCallback(async (path: string, body?: object) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/${path}`, {
        method: "POST",
        headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      if (!res.ok) throw new Error(await readError(res));
      const plans: Plan[] = (await res.json()).plans;
      setLive(plans);
      const m = plans.find((p) => p.interval === "month")?.amount ?? 0;
      const y = plans.find((p) => p.interval === "year")?.amount ?? 0;
      setNotice(`Live on the pricing page now: ${dollars(m)} a month and ${dollars(y)} a year.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the API.");
    } finally {
      setBusy(false);
    }
  }, []);

  const customers = data?.customers ?? [];
  const currency = data?.currency ?? "usd";
  const result = compare(customers, { month: month * 100, year: yearly * 100 }, leave);
  const playedPrice = customers.find((c) => c.interval === "month")?.price ?? liveMonth ?? 900;

  return (
    <>
      <div>
        <div className="text-[13px] font-semibold text-muted-foreground">Pricing playground</div>
        <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]" data-testid="headline">
          What if {app.brand} cost ${month}?
        </h1>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {error}
        </p>
      )}

      {loadFailed && data === null ? (
        <Button
          onClick={() => {
            setLoadFailed(false);
            setError(null);
            setAttempt((n) => n + 1);
          }}
          variant="outline"
          className="h-auto self-start rounded-xl px-4 py-[11px] text-sm font-semibold"
        >
          Try again
        </Button>
      ) : data === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : customers.length === 0 ? (
        <section className="rounded-card border border-border bg-card px-7 py-6" data-testid="no-customers">
          <h2 className="text-lg font-extrabold">No customers to rerun yet</h2>
          <p className="mt-1 text-[15px] text-body">
            Play a year in the{" "}
            <a href="/time-machine" className="font-semibold text-accent-text hover:underline">
              time machine
            </a>
            , then open the founder metrics and choose Refresh from Stripe. The playground reruns that year&apos;s real charges at the
            price you pick.
          </p>
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-[18px] rounded-card border border-border bg-card p-7">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <label htmlFor="monthly" className="font-bold">
                Monthly price for {app.brand === "SafePlate" ? "SafePlate Pro" : app.brand}
              </label>
              <span className="font-mono text-[28px] text-accent-text" data-testid="monthly-label">${month}</span>
            </div>
            <input
              id="monthly"
              type="range"
              min={MONTHLY_RANGE.min}
              max={MONTHLY_RANGE.max}
              step={1}
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="h-7 w-full accent-primary"
            />
            <div className="flex justify-between font-mono text-xs text-muted-foreground">
              <span>${MONTHLY_RANGE.min}</span>
              <span>today: {liveMonth ? dollars(liveMonth) : "…"}</span>
              <span>${MONTHLY_RANGE.max}</span>
            </div>

            <div className="flex flex-wrap items-baseline justify-between gap-3 pt-2">
              <label htmlFor="yearly" className="font-bold">
                Yearly price
              </label>
              <span className="font-mono text-[22px] text-accent-text" data-testid="yearly-label">${yearly}</span>
            </div>
            <input
              id="yearly"
              type="range"
              min={YEARLY_RANGE.min}
              max={YEARLY_RANGE.max}
              step={1}
              value={yearly}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-7 w-full accent-primary"
            />
            <div className="flex justify-between font-mono text-xs text-muted-foreground">
              <span>${YEARLY_RANGE.min}</span>
              <span>today: {liveYear ? dollars(liveYear) : app.ready && !app.hasYearly ? "no yearly plan" : "…"}</span>
              <span>${YEARLY_RANGE.max}</span>
            </div>

            <button
              type="button"
              onClick={() => setLeave((v) => !v)}
              aria-pressed={leave}
              className={`self-start rounded-full border px-4 py-2.5 text-sm font-semibold ${
                leave ? "border-primary bg-accent-tint text-accent-tint-text" : "border-border bg-card text-body"
              }`}
            >
              {leave ? "✓ " : ""}
              {leave ? `Assuming ${LEAVE_SHARE * 100}% of customers leave over the price change` : `Assume ${LEAVE_SHARE * 100}% of customers leave over the price change`}
            </button>
          </section>

          <div className="flex flex-wrap gap-5">
            <section className="min-w-0 flex-[1_1_300px] rounded-card border border-border bg-card px-7 py-6" data-testid="played">
              <div className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted-foreground">
                As played · {dollars(playedPrice)}
              </div>
              <Rows column={result.played} currency={currency} estimated={false} accent={false} />
            </section>
            <section className="min-w-0 flex-[1_1_300px] rounded-card border-2 border-primary bg-card px-[27px] py-[23px]" data-testid="rerun">
              <div className="text-[13px] font-bold uppercase tracking-[0.06em] text-accent-text">New price · ${month}</div>
              <Rows column={result.next} currency={currency} estimated accent />
            </section>
          </div>

          <section className="flex flex-wrap items-center justify-between gap-4 rounded-card bg-key-card px-7 py-[22px] text-key-card-foreground">
            <div>
              <div className="text-[13px] text-key-card-muted">Change in what you keep over the year</div>
              <div className="font-mono text-[30px]" data-testid="delta">
                {result.delta >= 0 ? "+" : "−"}
                {formatMoney(Math.abs(result.delta), currency)}
              </div>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {!atOriginal && (
                <Button
                  onClick={() => change("prices/restore")}
                  disabled={busy}
                  variant="outline"
                  className="h-auto rounded-xl px-[18px] py-[13px] text-sm font-bold"
                >
                  Restore {dollars(app.original.month)} and {dollars(app.original.year ?? app.original.month * 10)}
                </Button>
              )}
              <Button
                onClick={() => change("prices", { month: month * 100, year: yearly * 100 })}
                disabled={busy}
                className="h-auto rounded-xl px-[18px] py-[13px] text-sm font-bold"
              >
                {busy ? "Talking to Stripe…" : "Create this price in Stripe"}
              </Button>
            </div>
          </section>

          {notice && (
            <p role="status" className="-mt-2 text-[13px] text-success" data-testid="notice">
              {notice}{" "}
              <a href="/pricing" className="font-semibold underline">
                See the pricing page
              </a>
            </p>
          )}

          <p className="text-[13px] leading-relaxed text-muted-foreground" data-testid="footnote">
            &ldquo;As played&rdquo; is what Stripe really charged in the latest time machine year. The new column reruns those same
            charges at your prices, and the fee is an estimate: 2.9% + 30¢ per charge.
          </p>
        </>
      )}
    </>
  );
}
