"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { AddCustomerForm } from "@/components/time-machine/add-customer-form";
import { CELL_LABEL, CELL_STYLE, EVENTS, EventIcon, LEGEND } from "@/components/time-machine/events";
import { LaneRow } from "@/components/time-machine/lane-row";
import { Button } from "@/components/ui/button";
import { useApp } from "@/components/use-app";
import { formatMoney } from "@/lib/money";
import { shortDateUtc } from "@/lib/payment";
import type { Plan } from "@/lib/plans";
import {
  EMPTY_DRAFT,
  MAX_CUSTOMERS,
  MONTHS,
  activeAtYearEnd,
  addCustomer,
  clickCell,
  draftKey,
  laneTimeline,
  parseDraft,
  planSteps,
  progressLabel,
  removeCustomer,
  requestLanes,
  sandboxDate,
  totalsOf,
  type Draft,
  type EventType,
  type FirstCustomer,
  type Interval,
  type LaneSpec,
  type Run,
} from "@/lib/scenario";

const POLL_MS = 1500;
const REPLAY_MS = 380; // one billing period per tick when a saved year is played again

const FAILED_TO_LOAD = "Could not reach the API";

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const minus = (cents: number, currency: string) => `−${formatMoney(cents, currency)}`;
const planName = (interval: Interval) => (interval === "year" ? "Yearly" : "Monthly");
const priceText = (cents: number, currency: string) => formatMoney(cents, currency).replace(/\.00$/, "");

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body.detail === "string" ? body.detail : fallback;
}

/** The browser keeps an unplayed year, so a visit to another page does not lose it. Private mode may refuse. */
function savedDraft(periods: number[]): Draft {
  try {
    return parseDraft(localStorage.getItem(draftKey(periods)));
  } catch {
    return EMPTY_DRAFT;
  }
}

export function TimeMachineView() {
  const { brand, hasYearly } = useApp();
  const [first, setFirst] = useState<FirstCustomer | "none" | null>(null); // null while loading
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT); // the year being built, before it is first played
  const [plans, setPlans] = useState<Plan[]>([]); // what a customer added now would pay
  const [selected, setSelected] = useState<EventType | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [replay, setReplay] = useState<number | null>(null); // how many periods a replay has revealed
  const [hint, setHint] = useState<string | null>(null); // why the last click did nothing (touch screens have no hover)
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async <T,>(path: string): Promise<T | null> => {
    const res = await fetch(`/api/time-machine/${path}`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await readError(res, `Time machine request failed (${res.status})`));
    return res.json();
  }, []);

  // On load: who paid, and their year if it was played or is still going (a second tab follows the same one).
  useEffect(() => {
    let cancelled = false;
    Promise.all([read<FirstCustomer>("first-customer"), read<Run>("runs/latest")])
      .then(([payer, latest]) => {
        if (cancelled) return;
        if (payer) setDraft(savedDraft(payer.periods));
        setRun(latest);
        setFirst(payer ?? "none");
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : FAILED_TO_LOAD));
    return () => {
      cancelled = true;
    };
  }, [read]);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/plans", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body) => !cancelled && body && setPlans(body.plans))
      .catch(() => {}); // only the prices shown beside the plans depend on it
    return () => {
      cancelled = true;
    };
  }, []);

  // Stripe settles a period at a time in the background: keep asking until the year ends.
  useEffect(() => {
    if (run?.status !== "running") return;
    const timer = setTimeout(async () => {
      try {
        const next = await read<Run>(`runs/${run.run_id}`);
        if (next) setRun(next);
        else window.location.reload(); // a newer payment replaced this customer
      } catch (e) {
        setError(e instanceof Error ? e.message : FAILED_TO_LOAD);
        setRun({ ...run }); // try again on the next tick
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [run, read]);

  useEffect(() => {
    if (replay === null) return;
    const timer = setTimeout(() => setReplay(replay < MONTHS ? replay + 1 : null), REPLAY_MS);
    return () => clearTimeout(timer);
  }, [replay]);

  if (first === null) {
    return error ? (
      <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">{error}</p>
    ) : (
      <p className="text-sm text-muted-foreground">Loading…</p>
    );
  }

  if (first === "none") {
    return (
      <>
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Time machine · {brand}</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Build a year, then play it</h1>
        </div>
        <section className="rounded-card border border-border bg-card px-7 py-6" data-testid="no-first-customer">
          <h2 className="text-lg font-extrabold">Pay your first dollar first</h2>
          <p className="mt-1 text-[15px] text-body">
            The year starts with your first customer, on the day they paid. Subscribe on{" "}
            <Link href="/pricing" className="font-semibold text-accent-text hover:underline">
              Your first dollar
            </Link>
            , then come back.
          </p>
        </section>
      </>
    );
  }

  const payer = first;
  const { periods } = payer;
  const playing = starting || run?.status === "running";
  const done = run?.status === "done";
  const failedRun = run?.status === "failed" || run?.status === "stalled";
  // A year can only be built once: the customers' clocks never move back.
  const locked = playing || run !== null;
  const year: Draft = run
    ? {
        added: run.lanes.slice(1).map(({ name, interval, join_period }) => ({ name, interval, join_period })),
        events: run.lanes.flatMap((l, lane) => l.events.map((e) => ({ lane, ...e }))),
      }
    : draft;
  const customers: LaneSpec[] = [{ name: payer.name, interval: payer.interval, join_period: 0 }, ...year.added];
  const shown = customers.map((_, lane) => laneTimeline(payer, lane, run?.lanes[lane]?.months ?? [], replay ?? MONTHS));
  const totals = totalsOf(shown.flat());
  const active = activeAtYearEnd(shown);
  const steps = planSteps(customers, year.events, periods);
  const intervals: Interval[] = hasYearly ? ["month", "year"] : ["month"];
  const priceOf = (interval: Interval) => {
    const plan = plans.find((p) => p.interval === interval);
    return plan ? `${planName(interval)} ${priceText(plan.amount, plan.currency)}` : planName(interval);
  };
  // What they really pay once Stripe has charged them; before that, today's price.
  const rowPrice = (lane: number) => {
    const { interval } = customers[lane];
    const charged = run?.lanes[lane]?.months.find((m) => m.amount > 0);
    const amount = lane === 0 ? payer : charged;
    return amount ? `${planName(interval)} ${priceText(amount.amount, amount.currency)}` : priceOf(interval);
  };

  function summaryOf(lane: number) {
    if (!run) return "Not played yet";
    const count = shown[lane].filter((m) => ["paid", "failed", "pending"].includes(m.status)).length;
    const declined = shown[lane].some((m) => m.status === "failed");
    return `${count} ${count === 1 ? "invoice" : "invoices"}${declined ? " · card declined" : ""}`;
  }

  function change(next: (current: Draft) => Draft) {
    const changed = next(draft);
    setDraft(changed);
    try {
      localStorage.setItem(draftKey(periods), JSON.stringify(changed));
    } catch {
      // The year is still on screen; it just will not survive a reload.
    }
  }

  async function play() {
    setError(null);
    setSelected(null);
    if (done) {
      setReplay(1); // what Stripe already did, shown again: the clocks stay where they are
      return;
    }
    setStarting(true);
    try {
      const res = await fetch("/api/time-machine/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lanes: requestLanes(payer, year) }),
      });
      if (!res.ok) throw new Error(await readError(res, "Could not start the year"));
      const { run_id } = await res.json();
      const started = await read<Run>(`runs/${run_id}`);
      if (started) setRun(started);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the year");
      // Nothing started (for example a year is already running): show whatever is current.
      read<Run>("runs/latest").then((latest) => latest && setRun(latest)).catch(() => {});
    } finally {
      setStarting(false);
    }
  }

  let banner = "Add customers below, pick when they join, then drop events on their billing days.";
  if (selected) banner = `Placing “${EVENTS.find((e) => e.type === selected)?.label}”. Click a billing day after the customer joins. Click a placed event to remove it.`;
  if (selected && hint) banner = hint;
  if (playing) banner = "Playing: Stripe settles one billing period at a time for every customer, so this takes a few minutes.";
  else if (done) banner = "Done. Every number below comes from the invoices Stripe made. Play again shows this year once more.";
  else if (failedRun) banner = "This year stopped part way. Its customers and events are kept, and it carries on from where Stripe is.";

  let playLabel = "Play the year";
  if (failedRun) playLabel = "Resume the year";
  if (done) playLabel = "Play again";
  if (replay !== null) playLabel = `Playing ${shortDateUtc(periods[replay - 1])}, ${replay} of ${MONTHS}`;
  if (playing) playLabel = progressLabel(run?.status === "running" ? run.lanes[0].months.length : 0, periods);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Time machine · {brand}</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Build a year of customers, then play it</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Sandbox date</div>
            <div className="font-mono text-[15px]" aria-live="polite" data-testid="sandbox-date">
              {sandboxDate(shown[0], periods)}
            </div>
          </div>
          <Button onClick={play} disabled={playing || replay !== null} className="h-auto min-w-[150px] rounded-xl px-[18px] py-3 text-sm font-bold">
            {playLabel}
          </Button>
        </div>
      </div>

      <div
        data-testid="banner"
        className={`flex items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-[13px] font-semibold ${
          selected ? "bg-accent-tint text-accent-tint-text" : "bg-subtle text-body"
        }`}
      >
        <span>{banner}</span>
        {selected && (
          <button
            type="button"
            onClick={() => {
              setSelected(null);
              setHint(null);
            }}
            className="cursor-pointer font-bold underline"
          >
            Done
          </button>
        )}
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {error}
        </p>
      )}
      {failedRun && !playing && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          The year stopped early: {run?.error ?? "something went wrong"}. Press Resume the year to carry on.
        </p>
      )}

      <div className="flex flex-wrap items-stretch gap-[18px]">
        <section className="flex max-w-[220px] flex-[1_1_200px] flex-col gap-2 rounded-card border border-border bg-card p-4" aria-label="Events">
          <h2 className="px-1 pb-1 text-sm font-extrabold">Events</h2>
          {EVENTS.map((e) => {
            const on = selected === e.type;
            return (
              <button
                key={e.type}
                type="button"
                aria-pressed={on}
                disabled={locked}
                onClick={() => {
                  setSelected(on ? null : e.type);
                  setHint(null);
                }}
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl border-2 px-2.5 py-2 text-left text-foreground transition-colors hover:bg-subtle disabled:cursor-not-allowed disabled:opacity-60 ${
                  on ? e.style : "border-border"
                }`}
              >
                <span className={`flex size-8 shrink-0 items-center justify-center rounded-lg ${e.style}`}>
                  <EventIcon path={e.icon} />
                </span>
                <span className="flex flex-col gap-px">
                  <span className="text-[13px] font-bold">{e.label}</span>
                  <span className="text-[11px] font-medium text-muted-foreground">{e.desc}</span>
                </span>
              </button>
            );
          })}
          <p className="px-1 pt-1.5 text-[11px] leading-normal text-muted-foreground">Upgrades and seats arrive in the next step.</p>
        </section>

        <section className="min-w-0 flex-[999_1_560px] rounded-card border border-border bg-card px-5 py-[18px] sm:px-[22px]" aria-label="Billing timeline">
          <h2 className="mb-2 text-sm font-extrabold">
            Customers <span className="font-semibold text-muted-foreground" data-testid="customer-count">· {customers.length} of {MAX_CUSTOMERS}</span>
          </h2>
          <div className="mb-1 flex gap-1 font-mono text-[10px] text-muted-foreground sm:pl-[166px] sm:pr-[36px]" data-testid="period-heads">
            {periods.map((start, i) => (
              <span key={start} className={`min-w-0 flex-1 text-center ${replay === i + 1 ? "font-bold text-accent-text" : ""}`}>
                {shortDateUtc(start).split(" ").map((part) => (
                  <span key={part} className="block">{part}</span>
                ))}
              </span>
            ))}
          </div>
          {customers.map((customer, lane) => (
            <LaneRow
              key={customer.name}
              lane={lane}
              customer={customer}
              months={shown[lane]}
              events={year.events}
              periods={periods}
              price={rowPrice(lane)}
              summary={summaryOf(lane)}
              selected={selected}
              locked={locked}
              replay={replay}
              onCell={(month, blocked) => {
                setHint(blocked);
                if (!blocked) change((d) => ({ ...d, events: clickCell(d.events, lane, month, selected, customer) }));
              }}
              onRemove={() => change((d) => removeCustomer(d, lane))}
            />
          ))}
          {!locked && (
            <AddCustomerForm
              draft={draft}
              firstName={payer.name}
              periods={periods}
              intervals={intervals}
              priceOf={priceOf}
              onAdd={(customer) => change((d) => addCustomer(d, payer.name, customer))}
            />
          )}
          <ul className="mt-3 flex flex-wrap gap-[18px] border-t border-timeline pt-3 text-xs text-body">
            {LEGEND.map((cell) => (
              <li key={cell} className="flex items-center">
                <span className={`mr-1.5 inline-block h-2 w-[18px] rounded ${CELL_STYLE[cell]}`} aria-hidden="true" />
                {sentenceCase(CELL_LABEL[cell])}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <div className="flex flex-wrap gap-3.5">
        <div className="min-w-[170px] flex-1 rounded-2xl border border-border bg-card px-[18px] py-3.5">
          <div className="text-[13px] text-muted-foreground">Charged</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-charged">{formatMoney(totals.charged, first.currency)}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl border border-border bg-card px-[18px] py-3.5">
          <div className="text-[13px] text-muted-foreground">Stripe fees</div>
          <div className="mt-0.5 font-mono text-[23px] text-fee-text" data-testid="total-fees">{minus(totals.fees, first.currency)}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl border border-border bg-card px-[18px] py-3.5">
          <div className="text-[13px] text-muted-foreground">Active customers at year end</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-active">{active ?? "—"}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl bg-key-card px-[18px] py-3.5 text-key-card-foreground">
          <div className="text-[13px] text-key-card-muted">You keep</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-keep">{formatMoney(totals.keep, first.currency)}</div>
        </div>
      </div>

      <div className="flex flex-wrap gap-[18px]">
        <section className="min-w-0 flex-[1_1_380px] rounded-card border border-border bg-card px-[22px] py-[18px]">
          <h2 className="mb-1.5 text-sm font-extrabold">By customer</h2>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] uppercase tracking-[0.05em] text-muted-foreground">
                <th className="py-1.5 font-bold">Customer</th>
                <th className="py-1.5 text-right font-bold">Charged</th>
                <th className="py-1.5 text-right font-bold">Fees</th>
                <th className="py-1.5 text-right font-bold">You keep</th>
              </tr>
            </thead>
            <tbody>
              {customers.map((customer, lane) => {
                const own = totalsOf(shown[lane]);
                return (
                  <tr key={customer.name} data-testid="customer-row" className="border-t border-timeline">
                    <td className="py-2.5 font-semibold">
                      {customer.name} <span className="font-normal text-muted-foreground">· {planName(customer.interval).toLowerCase()}</span>
                    </td>
                    <td className="py-2.5 text-right font-mono">{formatMoney(own.charged, payer.currency)}</td>
                    <td className="py-2.5 text-right font-mono text-fee-text">{minus(own.fees, payer.currency)}</td>
                    <td className="py-2.5 text-right font-mono">{formatMoney(own.keep, payer.currency)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>

        <section className="min-w-0 flex-[1_1_380px] rounded-card border border-border bg-card px-[22px] py-[18px]">
          <h2 className="mb-1.5 text-sm font-extrabold">What Stripe will do</h2>
          {steps.length === 0 ? (
            <p className="text-sm text-muted-foreground">Only regular renewals. Add customers or events to see the Stripe calls Money Map will make.</p>
          ) : (
            <ul>
              {steps.map((s, i) => (
                <li key={i} className="flex gap-3.5 border-b border-timeline py-2.5 text-sm last:border-b-0">
                  <span className="w-14 shrink-0 font-mono text-[13px] text-muted-foreground">{s.when}</span>
                  <span className="flex-1">{s.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-card bg-accent-tint px-[22px] py-[18px] text-sm leading-relaxed text-accent-tint-text">
        <span className="font-extrabold">What Stripe is doing:</span> {payer.name} paid at checkout, and that customer was
        created on a <span className="font-mono text-[13px]">test clock</span>, so the year continues their real{" "}
        <span className="font-mono text-[13px]">Subscription</span> with no second charge. Each new customer gets their own
        clock, and their <span className="font-mono text-[13px]">Subscription</span> starts only when Play reaches the day they
        join. A clock only moves forward: for a fresh year,{" "}
        <Link href="/pricing" className="font-bold underline">
          pay a new first dollar
        </Link>
        .
      </section>
    </>
  );
}
