"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  buildGrid,
  describeEvents,
  displayClockTime,
  isAtStart,
  isYearComplete,
  type Cell,
  type TimeMachine,
  type TimelineEvent,
} from "@/lib/time-machine";

const POLL_MS = 1500;

const CELL_STYLE: Record<Cell, string> = {
  paid: "bg-cell-paid",
  covered: "bg-cell-covered",
  recovered: "bg-cell-paid outline outline-[3px] outline-cell-ring",
  pending: "bg-timeline outline outline-2 -outline-offset-2 outline-cell-paid",
  failed: "bg-[repeating-linear-gradient(90deg,var(--cell-failed)_0_6px,var(--cell-failed-hatch)_6px_10px)]",
  cancelled: "border border-dashed border-muted-foreground bg-transparent",
  upcoming: "bg-timeline",
};

const CELL_LABEL: Record<Cell, string> = {
  paid: "paid",
  covered: "covered by a yearly payment",
  recovered: "paid after a retry",
  pending: "invoice ready, not charged yet",
  failed: "payment failed",
  cancelled: "subscription cancelled",
  upcoming: "not yet",
};

// Every state a cell can be in, so the legend cannot drift from the grid.
const LEGEND: Cell[] = ["paid", "recovered", "covered", "pending", "failed", "cancelled", "upcoming"];

const sentenceCase = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// Customer label column plus the gap before the bars. The month header indents by the same amount.
const LABEL_COL = "170px";
const GAP = "gap-1.5 sm:gap-4";

const BADGE_STYLE: Record<TimelineEvent["tone"], string> = {
  success: "bg-success-bg text-success",
  failure: "bg-failure-bg text-failure",
  info: "bg-accent-tint text-accent-tint-text",
};

const sandboxDate = (unix: number) =>
  new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(
    unix * 1000,
  );

async function readError(res: Response, fallback: string): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return typeof body.detail === "string" ? body.detail : fallback;
}

function Obj({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[13px] text-accent-text">{children}</span>;
}

export function TimeMachineView() {
  const [machine, setMachine] = useState<TimeMachine | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [advancing, setAdvancing] = useState(false);

  const [refresh, setRefresh] = useState(0);
  const reload = () => setRefresh((n) => n + 1);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await fetch("/api/time-machine", { cache: "no-store" });
        if (!res.ok) throw new Error(await readError(res, `Time machine request failed (${res.status})`));
        const next: TimeMachine = await res.json();
        if (cancelled) return;
        setMachine(next);
        setAdvancing(next.advancing);
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not reach the API");
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [refresh]);

  // Stripe advances a clock in the background: keep asking until it says it is ready.
  useEffect(() => {
    if (!advancing) return;
    const timer = setTimeout(() => setRefresh((n) => n + 1), POLL_MS);
    return () => clearTimeout(timer);
  }, [advancing, machine]);

  async function advance() {
    if (machine && isYearComplete(machine)) return;
    setAdvancing(true);
    try {
      const res = await fetch("/api/time-machine/advance", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res, "Could not advance the clock"));
      setError(null);
      reload();
    } catch (e) {
      setAdvancing(false);
      setError(e instanceof Error ? e.message : "Could not advance the clock");
    }
  }

  if (!machine) {
    return error ? (
      <div role="alert" className="rounded-card border border-border bg-failure-bg p-7 text-sm font-semibold text-failure">
        The time machine is unavailable: {error}
      </div>
    ) : (
      <div role="status" className="rounded-card border border-border bg-card p-7 text-sm text-muted-foreground">
        Loading the sandbox clock from Stripe…
      </div>
    );
  }

  const grid = buildGrid(machine);
  const events = describeEvents(machine);
  const yearComplete = isYearComplete(machine);
  const atStart = isAtStart(machine);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Time machine</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Fast forward SafePlate&apos;s first year</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Sandbox date</div>
            <div className="font-mono text-base" aria-live="polite">{sandboxDate(displayClockTime(machine))}</div>
          </div>
          <Button
            onClick={advance}
            disabled={advancing || yearComplete}
            className="h-auto rounded-xl px-[18px] py-3 text-sm font-semibold"
          >
            {yearComplete ? "Year complete" : advancing ? "Advancing…" : "Advance one month"}
          </Button>
        </div>
      </div>

      {yearComplete ? (
        <p className="text-[13px] text-muted-foreground">
          The first year is done. A test clock only moves forward, so to start again delete it in the Stripe Dashboard and run{" "}
          <span className="font-mono">make seed</span>.
        </p>
      ) : (
        atStart && (
          <p className="text-[13px] text-muted-foreground">
            Everyone has just subscribed. Advance one month to see the first renewals.
          </p>
        )
      )}

      {error && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {error}
        </p>
      )}

      <section
        className="rounded-card border border-border bg-card px-5 py-6 sm:px-7"
        aria-label="Billing timeline"
        style={{ "--label-col": LABEL_COL } as React.CSSProperties}
      >
        <div className={`mb-2.5 flex ${GAP} font-mono text-xs text-muted-foreground sm:pl-[var(--label-col)]`} aria-hidden="true">
          {grid.months.map((m, i) => (
            <span key={i} className="min-w-0 flex-1 text-center">
              <span className="hidden sm:inline">{m.label}</span>
              <span className="sm:hidden">{m.label.charAt(0)}</span>
            </span>
          ))}
        </div>
        {grid.rows.map((row) => {
          const failed = row.cells.includes("failed");
          return (
            <div
              key={row.name}
              className="flex flex-col gap-2 border-t border-timeline py-3.5 sm:flex-row sm:items-center sm:gap-4"
            >
              <div className="shrink-0 sm:w-[calc(var(--label-col)-1rem)]">
                <div className="font-bold">{row.name}</div>
                <div className="text-xs text-muted-foreground">
                  Pro {row.interval === "year" ? "yearly" : "monthly"} · {row.invoiceCount}{" "}
                  {row.invoiceCount === 1 ? "invoice" : "invoices"}
                  {failed ? " · card declined" : ""}
                </div>
              </div>
              <ul className={`flex flex-1 items-center ${GAP}`}>
                {row.cells.map((cell, i) => (
                  <li
                    key={i}
                    tabIndex={0}
                    className={`group relative h-4 min-w-0 flex-1 rounded-md outline-offset-2 focus-visible:outline-2 focus-visible:outline-accent-text ${CELL_STYLE[cell]}`}
                  >
                    {/* Shown on hover, keyboard focus and tap; always in the DOM for screen readers. */}
                    <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-semibold text-background opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100">
                      {row.name}, {grid.months[i].label}: {CELL_LABEL[cell]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        <ul className="mt-3.5 flex flex-wrap gap-[18px] text-xs text-body">
          {LEGEND.filter((cell) => grid.rows.some((row) => row.cells.includes(cell))).map((cell) => (
            <li key={cell} className="flex items-center">
              <span className={`mr-1.5 inline-block h-2 w-[18px] rounded ${CELL_STYLE[cell]}`} aria-hidden="true" />
              {sentenceCase(CELL_LABEL[cell])}
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-wrap gap-5">
        <section className="min-w-0 flex-[999_1_420px] rounded-card border border-border bg-card px-7 py-6">
          <h2 className="mb-3 font-bold">What just happened</h2>
          <ul className="flex flex-col">
            {events.map((e) => (
              <li key={e.id} className="flex gap-3.5 border-b border-timeline py-3 last:border-b-0">
                <span className="w-16 shrink-0 font-mono text-[13px] text-muted-foreground">{e.date}</span>
                <span className="flex-1">{e.text}</span>
                <span className={`h-fit rounded-full px-2.5 py-1 text-xs font-bold ${BADGE_STYLE[e.tone]}`}>{e.badge}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="min-w-0 flex-[1_1_280px] rounded-card border border-border bg-card p-[22px] text-sm leading-relaxed text-body">
          <h2 className="mb-2 font-bold text-foreground">What Stripe is doing</h2>
          <div className="flex flex-col gap-2.5">
            <p>A <Obj>Subscription</Obj> is the standing agreement to bill a customer for a Price every month or year.</p>
            <p>Each billing period creates an <Obj>Invoice</Obj>. Paying it is what moves the money.</p>
            <p>A <Obj>Test clock</Obj> moves sandbox time forward, so a year of billing runs in seconds.</p>
            <p>When a card is declined, the invoice stays open and Stripe retries it on a schedule. That is a <Obj>failed payment</Obj>. If every retry fails, your billing settings decide what happens next: here, Stripe cancels the subscription.</p>
          </div>
        </section>
      </div>
    </>
  );
}
