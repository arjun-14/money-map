"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import type { PlanCatalog } from "@/lib/plans";
import {
  cellsFor,
  clickCell,
  monthLabel,
  planSteps,
  sandboxDate,
  switchPlan,
  type Cell,
  declinesCard,
  type EventType,
  type PlacedEvent,
  type Run,
} from "@/lib/scenario";

const POLL_MS = 1500;
const NAMES = ["Priya", "Marco", "Lena"];
type Plan = "month" | "year";
const DEFAULT_PLANS: Plan[] = ["month", "year", "month"];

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
  paid: "bg-cell-paid",
  covered: "bg-cell-covered",
  recovered: "bg-cell-paid outline outline-[3px] outline-cell-ring",
  pending: "bg-timeline outline outline-2 -outline-offset-2 outline-cell-paid",
  failed: "bg-[repeating-linear-gradient(90deg,var(--cell-failed)_0_6px,var(--cell-failed-hatch)_6px_10px)]",
  cancelled: "border border-dashed border-muted-foreground bg-transparent",
  upcoming: "bg-subtle",
};

const CELL_LABEL: Record<Cell, string> = {
  paid: "paid",
  covered: "covered by a yearly payment",
  recovered: "paid after a retry",
  pending: "invoice ready, not charged yet",
  failed: "payment failed",
  cancelled: "subscription cancelled",
  upcoming: "not played yet",
};

const LEGEND: Cell[] = ["paid", "recovered", "covered", "failed", "cancelled"];

const YEARLY_FAIL_REASON = "Yearly customers pay once up front, so a card can't fail this year.";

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
  const [plans, setPlans] = useState<Plan[]>(DEFAULT_PLANS);
  // The prices of the app these screens are running on (SafePlate's, or the visitor's own).
  const [catalog, setCatalog] = useState<PlanCatalog | null>(null);
  const price = (interval: Plan) => catalog?.plans.find((p) => p.interval === interval);
  const hasYearly = !catalog || !!price("year");
  const [events, setEvents] = useState<PlacedEvent[]>([]);
  const [selected, setSelected] = useState<EventType | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [hint, setHint] = useState<string | null>(null); // why the last click did nothing (touch screens have no hover)
  const [cleared, setCleared] = useState(false); // Clear hides the played year; the saved run stays on the server
  const [loaded, setLoaded] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Put a saved run's scenario back into the builder (page load and replay).
  const adopt = useCallback((next: Run) => {
    setPlans(next.lanes.map((l) => l.interval));
    setEvents(next.lanes.flatMap((l, lane) => l.events.map((e) => ({ lane, month: e.month, type: e.type }))));
  }, []);

  useEffect(() => {
    fetch("/api/plans", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: PlanCatalog | null) => {
        if (!body) return;
        setCatalog(body);
        if (!body.plans.some((p) => p.interval === "year")) setPlans(["month", "month", "month"]); // no yearly price to subscribe to
      })
      .catch(() => {});
  }, []);

  const fetchRun = useCallback(async (path: string): Promise<Run | null> => {
    const res = await fetch(`/api/time-machine/runs/${path}`, { cache: "no-store" });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(await readError(res, `Time machine request failed (${res.status})`));
    return res.json();
  }, []);

  // On load: pick up the latest run, finished or still going (a second tab follows the same run).
  // Once only: a hot reload re-runs effects, and restoring again would put old events back on top of
  // whatever the visitor has done since (for example after Clear events).
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    let cancelled = false;
    fetchRun("latest")
      .then((latest) => {
        if (cancelled) return;
        restored.current = true;
        if (latest) {
          setRun(latest);
          adopt(latest);
        }
      })
      .catch((e) => !cancelled && setError(e instanceof Error ? e.message : "Could not reach the API"))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, [adopt, fetchRun]);

  const playing = starting || run?.status === "running";
  const view = cleared ? null : run; // what the results panels show; Clear hides it
  // Edits made before the saved run arrives would be overwritten by it, so wait for it.
  const busy = playing || !loaded;
  // A completed year is read-only: its cells are what Stripe did. Clear events is the way back.
  const locked = busy || view?.status === "done";

  // Stripe settles a month at a time in the background: keep asking until the run ends.
  useEffect(() => {
    if (run?.status !== "running") return;
    const timer = setTimeout(async () => {
      try {
        const next = await fetchRun(run.run_id);
        if (next) setRun(next);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not reach the API");
      }
    }, POLL_MS);
    return () => clearTimeout(timer);
  }, [run, fetchRun]);

  async function play() {
    setStarting(true);
    setError(null);
    setSelected(null);
    setRun(null); // the old year's numbers must not pose as the new year's
    setCleared(false);
    try {
      const scenario = {
        lanes: NAMES.map((name, lane) => ({
          name,
          interval: plans[lane],
          events: events.filter((e) => e.lane === lane).map(({ month, type }) => ({ month, type })),
        })),
      };
      const res = await fetch("/api/time-machine/runs", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(scenario),
      });
      if (!res.ok) throw new Error(await readError(res, "Could not start the year"));
      const { run_id } = await res.json();
      const started = await fetchRun(run_id);
      if (started) setRun(started);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not start the year");
      // Nothing started (for example a year is already running): show whatever is current again.
      fetchRun("latest").then((latest) => latest && setRun(latest)).catch(() => {});
    } finally {
      setStarting(false);
    }
  }

  function clear() {
    setEvents([]);
    setSelected(null);
    setCleared(true);
  }

  const specs = NAMES.map((name, lane) => ({ name, interval: plans[lane] }));
  const steps = planSteps(specs, events);
  const allMonths = view?.lanes.flatMap((l) => l.months) ?? [];
  const failedRun = view?.status === "failed" || view?.status === "stalled";
  const currency = view?.totals.currency ?? "usd";
  let banner = "Choose an event, then click a month to place it. Click a placed event to remove it.";
  if (selected) banner = `Placing “${EVENTS.find((e) => e.type === selected)?.label}”. Click a month in any lane.`;
  if (selected && hint) banner = hint;
  if (playing) banner = "Playing: Stripe settles one month at a time, so this takes a minute or two.";
  else if (view?.status === "done") banner = "Done. Every number below comes from the invoices Stripe made. Press Clear events to build a new year.";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Time machine</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Build a year, then play it</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="rounded-xl border border-border bg-card px-3.5 py-2">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">Sandbox date</div>
            <div className="font-mono text-[15px]" aria-live="polite" data-testid="sandbox-date">
              {sandboxDate(allMonths)}
            </div>
          </div>
          <Button variant="outline" onClick={clear} disabled={busy} className="h-auto rounded-xl px-3.5 py-3 text-sm font-semibold">
            Clear events
          </Button>
          <Button onClick={play} disabled={playing || !loaded} className="h-auto min-w-[150px] rounded-xl px-[18px] py-3 text-sm font-bold">
            {playing ? "Playing…" : view ? "Play again" : "Play the year"}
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
          The year stopped early: {view?.error ?? "something went wrong"}. Press Play to try again.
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
          <div className="mb-1 flex gap-1.5 font-mono text-[11px] text-muted-foreground sm:pl-[186px]" aria-hidden="true">
            {Array.from({ length: 12 }, (_, m) => (
              <span key={m} className="min-w-0 flex-1 text-center">
                {monthLabel(m)}
              </span>
            ))}
          </div>
          {NAMES.map((name, lane) => {
            const runLane = view?.lanes[lane];
            const cells = cellsFor(runLane?.months ?? []);
            const invoiceCount = runLane?.months.filter((m) => ["paid", "failed", "pending"].includes(m.status)).length ?? 0;
            const declined = runLane?.months.some((m) => m.status === "failed");
            return (
              <div key={name} className="flex flex-col gap-2 border-t border-timeline py-3 sm:flex-row sm:items-center sm:gap-1.5">
                <div className="flex shrink-0 flex-col gap-1.5 sm:w-[180px]">
                  <div className="text-[15px] font-extrabold">{name}</div>
                  <div role="group" aria-label={`${name} plan`} className="inline-flex self-start rounded-[10px] bg-subtle p-[3px]">
                    {(hasYearly ? (["month", "year"] as const) : (["month"] as const)).map((interval) => (
                      <button
                        key={interval}
                        type="button"
                        aria-pressed={plans[lane] === interval}
                        disabled={locked}
                        onClick={() => {
                          setPlans((p) => p.map((v, i) => (i === lane ? interval : v)));
                          setEvents((list) => switchPlan(list, lane, interval));
                          setHint(null);
                          setCleared(true); // an edit starts a new scenario: the old year no longer applies
                        }}
                        className={`min-h-[30px] cursor-pointer rounded-lg px-2 py-1.5 text-[11px] font-bold disabled:cursor-not-allowed ${
                          plans[lane] === interval ? "bg-card text-accent-text shadow-sm" : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {interval === "month" ? "Monthly" : "Yearly"}
                        {price(interval) ? ` ${formatMoney(price(interval)!.amount, price(interval)!.currency).replace(/\.00$/, "")}` : ""}
                      </button>
                    ))}
                  </div>
                  <div className="text-xs text-muted-foreground" data-testid={`lane-summary-${name}`}>
                    {runLane
                      ? `${invoiceCount} ${invoiceCount === 1 ? "invoice" : "invoices"}${declined ? " · card declined" : ""}`
                      : "Not played yet"}
                  </div>
                </div>
                <div role="group" aria-label={`${name}, 12 months`} className="flex flex-1 gap-1.5">
                  {cells.map((cell, month) => {
                    const placed = events.find((e) => e.lane === lane && e.month === month);
                    const def = EVENTS.find((e) => e.type === placed?.type);
                    // A declined card needs a renewal, and a yearly customer has none inside the year.
                    const blocked = declinesCard(selected) && plans[lane] === "year" && month > 0;
                    const label = cell === "upcoming" && def ? def.label : CELL_LABEL[cell] + (def ? ` (${def.label})` : "");
                    return (
                      <div key={month} className="group relative flex min-w-0 flex-1">
                      <button
                        type="button"
                        aria-label={`${name}, ${monthLabel(month)}: ${label}${blocked ? `. ${YEARLY_FAIL_REASON}` : ""}`}
                        title={blocked ? undefined : `${name}, ${monthLabel(month)}: ${label}`}
                        disabled={locked || month === 0}
                        aria-disabled={blocked || undefined}
                        onClick={() => {
                          if (blocked) {
                            setHint(YEARLY_FAIL_REASON);
                            return;
                          }
                          setHint(null);
                          setEvents((list) => clickCell(list, lane, month, selected, plans[lane]));
                          setCleared(true);
                        }}
                        className={`flex h-11 w-full min-w-0 items-center justify-center rounded-[10px] outline-offset-2 transition-colors focus-visible:outline-2 focus-visible:outline-accent-text ${CELL_STYLE[cell]} ${
                          def ? `border-2 ${def.style}` : ""
                        } ${blocked ? "cursor-not-allowed opacity-50" : month === 0 || locked ? "cursor-default" : "cursor-pointer hover:brightness-95"}`}
                      >
                        {def && <EventIcon path={def.icon} />}
                      </button>
                        {blocked && (
                          <span
                            aria-hidden="true"
                            data-testid={`tip-${name}-${month}`}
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
              </div>
            );
          })}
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
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-charged">{formatMoney(view?.totals.charged ?? 0, currency)}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl border border-border bg-card px-[18px] py-3.5">
          <div className="text-[13px] text-muted-foreground">Stripe fees</div>
          <div className="mt-0.5 font-mono text-[23px] text-fee-text" data-testid="total-fees">{minus(view?.totals.fees ?? 0, currency)}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl border border-border bg-card px-[18px] py-3.5">
          <div className="text-[13px] text-muted-foreground">Refunds</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-refunds">{minus(view?.totals.refunds ?? 0, currency)}</div>
        </div>
        <div className="min-w-[170px] flex-1 rounded-2xl bg-key-card px-[18px] py-3.5 text-key-card-foreground">
          <div className="text-[13px] text-key-card-muted">You keep</div>
          <div className="mt-0.5 font-mono text-[23px]" data-testid="total-keep">{formatMoney(view?.totals.keep ?? 0, currency)}</div>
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
              {(view?.by_customer ?? []).map((r) => (
                <tr key={r.name} data-testid={`customer-row-${r.name}`} className="border-t border-timeline">
                  <td className="py-2.5 font-semibold">
                    {r.name} <span className="font-normal text-muted-foreground">· {r.plan === "year" ? "yearly" : "monthly"}</span>
                  </td>
                  <td className="py-2.5 text-right font-mono">{formatMoney(r.charged, currency)}</td>
                  <td className="py-2.5 text-right font-mono text-fee-text">{minus(r.fees, currency)}</td>
                  <td className="py-2.5 text-right font-mono">{formatMoney(r.keep, currency)}</td>
                </tr>
              ))}
              {!view && (
                <tr>
                  <td colSpan={4} className="border-t border-timeline py-3 text-muted-foreground">
                    Play the year to see what each customer paid.
                  </td>
                </tr>
              )}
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
                  <span className="w-10 shrink-0 font-mono text-[13px] text-muted-foreground">{s.when}</span>
                  <span className="flex-1">{s.text}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
