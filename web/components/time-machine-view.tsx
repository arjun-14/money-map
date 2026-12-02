"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useApp } from "@/components/use-app";
import { formatMoney } from "@/lib/money";
import { shortDateUtc } from "@/lib/payment";
import {
  MONTHS,
  cellsFor,
  clickCell,
  planSteps,
  sandboxDate,
  timeline,
  totalsOf,
  type Cell,
  declinesCard,
  type EventType,
  type FirstCustomer,
  type PlacedEvent,
  type Run,
} from "@/lib/scenario";

const POLL_MS = 1500;
const REPLAY_MS = 380; // one billing period per tick when a saved year is played again

// The event tray is a registry: later slices add upgrade and refund by adding an entry.
const EVENTS: { type: EventType; label: string; desc: string; icon: string; style: string }[] = [
  {
    type: "fail",
    label: "Card fails",
    desc: "Declined, Stripe retries",
    icon: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M15 9l-6 6M9 9l6 6",
    style: "border-failure bg-failure-bg text-failure",
  },
  {
    type: "recover",
    label: "Card fails, then recovers",
    desc: "Declined, then the retry pays",
    icon: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M8 12.5l2.7 2.7L16 9.5",
    style: "border-success bg-success-bg text-success",
  },
  {
    type: "cancel",
    label: "Cancel",
    desc: "No renewals after this",
    icon: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M5.7 5.7l12.6 12.6",
    style: "border-muted-foreground bg-subtle text-body",
  },
];

const CELL_STYLE: Record<Cell, string> = {
  checkout: "bg-cell-checkout text-cell-checkout-text",
  paid: "bg-cell-paid",
  covered: "bg-cell-covered",
  recovered: "bg-cell-paid outline outline-[3px] outline-cell-ring",
  pending: "bg-timeline outline outline-2 -outline-offset-2 outline-cell-paid",
  failed: "bg-[repeating-linear-gradient(90deg,var(--cell-failed)_0_6px,var(--cell-failed-hatch)_6px_10px)]",
  cancelled: "border border-dashed border-muted-foreground bg-transparent",
  upcoming: "bg-subtle",
};

const CELL_LABEL: Record<Cell, string> = {
  checkout: "paid at checkout",
  paid: "paid",
  covered: "covered by a yearly payment",
  recovered: "paid after a retry",
  pending: "invoice ready, not charged yet",
  failed: "payment failed",
  cancelled: "subscription cancelled",
  upcoming: "not played yet",
};

const LEGEND: Cell[] = ["checkout", "paid", "recovered", "covered", "failed", "cancelled"];

const YEARLY_FAIL_REASON = "Yearly customers pay once up front, so a card can't fail this year.";
const FAILED_TO_LOAD = "Could not reach the API";

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const minus = (cents: number, currency: string) => `−${formatMoney(cents, currency)}`;

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body.detail === "string" ? body.detail : fallback;
}

function EventIcon({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

export function TimeMachineView() {
  const { brand } = useApp();
  const [first, setFirst] = useState<FirstCustomer | "none" | null>(null); // null while loading
  const [draft, setDraft] = useState<PlacedEvent[]>([]); // the events placed before the year is first played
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
        setRun(latest);
        setFirst(payer ?? "none");
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : FAILED_TO_LOAD));
    return () => {
      cancelled = true;
    };
  }, [read]);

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

  const { periods } = first;
  const playing = starting || run?.status === "running";
  const done = run?.status === "done";
  const failedRun = run?.status === "failed" || run?.status === "stalled";
  // A year can only be built once: the customer's clock never moves back.
  const locked = playing || run !== null;
  const events = run ? run.lanes[0].events.map((e) => ({ lane: 0, month: e.month, type: e.type })) : draft;
  const shown = timeline(first, run?.lanes[0].months ?? [], replay ?? MONTHS);
  const totals = totalsOf(shown);
  const cells = cellsFor(shown);
  const invoiceCount = shown.filter((m) => ["paid", "failed", "pending"].includes(m.status)).length;
  const declined = shown.some((m) => m.status === "failed");
  const steps = planSteps([first], events, periods);
  const price = formatMoney(first.amount, first.currency).replace(/\.00$/, "");
  const plan = first.interval === "year" ? "Yearly" : "Monthly";

  async function play() {
    setError(null);
    setSelected(null);
    if (done) {
      setReplay(1); // what Stripe already did, shown again: the clock stays where it is
      return;
    }
    setStarting(true);
    try {
      const { name, interval } = first as FirstCustomer;
      const lane = { name, interval, events: events.map(({ month, type }) => ({ month, type })) };
      const res = await fetch("/api/time-machine/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ lanes: [lane] }),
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

  let banner = "Choose an event, then click a billing day to place it. Click a placed event to remove it.";
  if (selected) banner = `Placing “${EVENTS.find((e) => e.type === selected)?.label}”. Click a billing day after checkout.`;
  if (selected && hint) banner = hint;
  if (playing) banner = "Playing: Stripe settles one billing period at a time, so this takes a minute or two.";
  else if (done) banner = "Done. Every number below comes from the invoices Stripe made. Play again shows this year once more.";
  else if (failedRun) banner = "This year stopped part way. Its events are kept, and it carries on from where Stripe is.";

  let playLabel = "Play the year";
  if (failedRun) playLabel = "Resume the year";
  if (done) playLabel = "Play again";
  if (replay !== null) playLabel = `Playing ${shortDateUtc(periods[replay - 1])}…`;
  if (playing) playLabel = "Playing…";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Time machine · {brand}</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Build a year, then play it</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Sandbox date</div>
            <div className="font-mono text-[15px]" aria-live="polite" data-testid="sandbox-date">
              {sandboxDate(shown, periods)}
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
        </section>

        <section className="min-w-0 flex-[999_1_560px] rounded-card border border-border bg-card px-5 py-[18px] sm:px-[22px]" aria-label="Billing timeline">
          <div className="mb-2 text-sm font-extrabold">Your first customer</div>
          <div className="mb-1 flex gap-1 font-mono text-[10px] text-muted-foreground sm:pl-[166px] sm:pr-[36px]" data-testid="period-heads">
            {periods.map((start, i) => (
              <span key={start} className={`min-w-0 flex-1 text-center ${replay === i + 1 ? "font-bold text-accent-text" : ""}`}>
                {shortDateUtc(start).split(" ").map((part) => (
                  <span key={part} className="block">{part}</span>
                ))}
              </span>
            ))}
          </div>
          <div className="flex flex-col gap-2 border-t border-timeline py-3 sm:flex-row sm:items-center sm:gap-1">
            <div className="flex shrink-0 flex-col items-start gap-1 sm:w-[162px]">
              <div className="max-w-full truncate text-[15px] font-extrabold">{first.name}</div>
              <span className="rounded-full bg-success-bg px-[7px] py-[3px] text-[10px] font-extrabold text-success">FIRST PAYMENT</span>
              <div className="text-xs text-muted-foreground">{plan} {price} · paid at checkout</div>
              <div className="text-xs text-muted-foreground" data-testid="lane-summary">
                {run ? `${invoiceCount} ${invoiceCount === 1 ? "invoice" : "invoices"}${declined ? " · card declined" : ""}` : "Not played yet"}
              </div>
            </div>
            <div role="group" aria-label={`${first.name}, 12 billing periods`} className="flex flex-1 gap-1">
              {cells.map((cell, month) => {
                const placed = events.find((e) => e.month === month);
                const def = EVENTS.find((e) => e.type === placed?.type);
                // A declined card needs a renewal, and a yearly customer has none inside the year.
                const blocked = !locked && declinesCard(selected) && first.interval === "year" && month > 0;
                const label = cell === "upcoming" && def ? def.label : CELL_LABEL[cell] + (def ? ` (${def.label})` : "");
                const name = `${first.name}, ${shortDateUtc(periods[month])}`;
                return (
                  <div key={month} className="group relative flex min-w-0 flex-1">
                    <button
                      type="button"
                      aria-label={`${name}: ${label}${blocked ? `. ${YEARLY_FAIL_REASON}` : ""}`}
                      title={blocked ? undefined : `${name}: ${label}`}
                      disabled={locked || month === 0}
                      aria-disabled={blocked || undefined}
                      onClick={() => {
                        if (blocked) {
                          setHint(YEARLY_FAIL_REASON);
                          return;
                        }
                        setHint(null);
                        setDraft((list) => clickCell(list, 0, month, selected, first.interval));
                      }}
                      className={`flex h-11 w-full min-w-0 items-center justify-center rounded-[10px] text-[13px] font-extrabold outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text ${CELL_STYLE[cell]} ${
                        def ? `border-2 ${def.style}` : ""
                      } ${replay === month + 1 ? "ring-[3px] ring-cell-ring" : ""} ${
                        blocked ? "cursor-not-allowed opacity-50" : month === 0 || locked ? "cursor-default" : "cursor-pointer hover:brightness-95"
                      }`}
                    >
                      {def ? <EventIcon path={def.icon} /> : cell === "checkout" ? <span aria-hidden="true">✓</span> : null}
                    </button>
                    {blocked && (
                      <span
                        aria-hidden="true"
                        data-testid={`tip-${month}`}
                        className={`pointer-events-none absolute bottom-full z-10 mb-1.5 w-max max-w-[240px] rounded-md bg-foreground px-2 py-1 text-center text-xs font-semibold text-background opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 ${
                          month >= 8 ? "right-0" : month <= 3 ? "left-0" : "left-1/2 -translate-x-1/2"
                        }`}
                      >
                        {YEARLY_FAIL_REASON}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            <span title="Paid on Your first dollar, so they stay" className="hidden size-8 shrink-0 items-center justify-center text-muted-foreground sm:flex">
              <EventIcon path="M5 11h14v9H5zM8 11V8a4 4 0 0 1 8 0v3" />
              <span className="sr-only">Paid on Your first dollar, so they stay</span>
            </span>
          </div>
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
          <div className="text-[13px] text-muted-foreground">Refunds</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-refunds">{minus(0, first.currency)}</div>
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
              <tr data-testid="customer-row" className="border-t border-timeline">
                <td className="py-2.5 font-semibold">
                  {first.name} <span className="font-normal text-muted-foreground">· {plan.toLowerCase()}</span>
                </td>
                <td className="py-2.5 text-right font-mono">{formatMoney(totals.charged, first.currency)}</td>
                <td className="py-2.5 text-right font-mono text-fee-text">{minus(totals.fees, first.currency)}</td>
                <td className="py-2.5 text-right font-mono">{formatMoney(totals.keep, first.currency)}</td>
              </tr>
            </tbody>
          </table>
        </section>

        <section className="min-w-0 flex-[1_1_380px] rounded-card border border-border bg-card px-[22px] py-[18px]">
          <h2 className="mb-1.5 text-sm font-extrabold">What Stripe will do</h2>
          {steps.length === 0 ? (
            <p className="text-sm text-muted-foreground">Only regular renewals. Add events to see the Stripe calls Money Map will make.</p>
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
        <span className="font-extrabold">What Stripe is doing:</span> {first.name} paid at checkout, and that customer was
        created on a <span className="font-mono text-[13px]">test clock</span>. Play moves that clock forward one billing
        period at a time, so the year continues their real <span className="font-mono text-[13px]">Subscription</span> with
        no second charge. A clock only moves forward: for a fresh year,{" "}
        <Link href="/pricing" className="font-bold underline">
          pay a new first dollar
        </Link>
        .
      </section>
    </>
  );
}
