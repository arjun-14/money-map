"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import {
  flowAddsUp,
  flowRows,
  headline,
  monthLabel,
  pageOf,
  sankeyBands,
  shortDate,
  type Band,
  type Flow,
  type FlowRow,
  type FlowTransaction,
  type StepId,
  type Tone,
} from "@/lib/flow";
import { formatMoney } from "@/lib/money";

const DOT: Record<Tone, string> = {
  charge: "bg-foreground",
  fee: "bg-fee",
  refund: "bg-refund",
  dispute: "bg-failure",
  payout: "bg-primary",
  balance: "bg-dot-neutral",
};

const AMOUNT: Record<Tone, string> = {
  charge: "",
  fee: "text-fee-text",
  refund: "text-refund-text",
  dispute: "text-failure",
  payout: "",
  balance: "",
};

const BAND: Record<Band["id"], { fill: string; node: string; label: string }> = {
  keep: { fill: "fill-band-net", node: "fill-primary", label: "You keep" },
  fees: { fill: "fill-band-fee", node: "fill-fee", label: "Stripe fees" },
  refunds: { fill: "fill-band-refund", node: "fill-refund", label: "Refunds" },
  disputes: { fill: "fill-band-dispute", node: "fill-failure", label: "Disputes" },
};

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {}
  return `Something went wrong (${res.status}).`;
}

function Term({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[13px]">{children}</span>;
}

const SVG_W = 880;
const BAR_H = 252;
const TOP = 24;
const GAP = 12; // space between the bars on the right
const MIN_BAND = 8;
const PAGE_SIZE = 8; // transactions shown at once

function Sankey({ flow }: { flow: Flow }) {
  const bands = sankeyBands(flow, BAR_H, MIN_BAND);
  if (bands.length === 0) {
    return <p className="py-16 text-center text-sm text-muted-foreground">No money moved in {monthLabel(flow.month)}.</p>;
  }
  const height = TOP * 2 + BAR_H + GAP * (bands.length - 1);
  const keepLabel = flow.paid_out > 0 && flow.on_the_way === 0 ? "Paid out to your bank" : "You keep";
  const amountOf = (id: Band["id"]) =>
    id === "keep" ? flow.net : Math.abs(id === "fees" ? flow.fees : id === "refunds" ? flow.refunds : flow.disputes);
  const alt = `Money flow: ${formatMoney(flow.charged, flow.currency)} charged. ${bands
    .map((b) => `${formatMoney(amountOf(b.id), flow.currency)} ${b.id === "keep" ? "kept" : BAND[b.id].label.toLowerCase()}`)
    .join(", ")}.`;

  return (
    <svg viewBox={`0 0 ${SVG_W} ${height}`} className="block h-auto w-full" role="img" aria-label={alt} data-testid="sankey">
      <rect x={0} y={TOP} width={16} height={BAR_H} rx={4} className="fill-foreground" />
      {bands.map((b, i) => {
        const ly = TOP + b.y;
        const ry = TOP + b.y + i * GAP;
        return (
          <g key={b.id} data-band={b.id}>
            <path
              d={`M16,${ly} C440,${ly} 440,${ry} ${SVG_W - 16},${ry} L${SVG_W - 16},${ry + b.h} C440,${ry + b.h} 440,${ly + b.h} 16,${ly + b.h} Z`}
              className={BAND[b.id].fill}
            />
            <rect x={SVG_W - 16} y={ry} width={16} height={b.h} rx={4} className={BAND[b.id].node} />
            <text
              x={SVG_W - 28}
              y={ry + b.h / 2}
              textAnchor="end"
              dominantBaseline="middle"
              className="fill-foreground font-sans text-[13px] font-bold"
            >
              {b.id === "keep" ? keepLabel : BAND[b.id].label}
              <tspan className="fill-body font-mono text-[12px] font-normal" dx={8}>
                {formatMoney(amountOf(b.id), flow.currency)}
              </tspan>
            </text>
          </g>
        );
      })}
      <text x={30} y={TOP + BAR_H / 2 - 4} className="fill-foreground font-sans text-[15px] font-bold">
        Charged
      </text>
      <text x={30} y={TOP + BAR_H / 2 + 16} className="fill-body font-mono text-[14px]">
        {formatMoney(flow.charged, flow.currency)}
      </text>
    </svg>
  );
}

function TransactionList({ step, currency, rows, total }: { step: StepId; currency: string; rows: FlowTransaction[]; total: number }) {
  const [page, setPage] = useState(0);
  const view = pageOf(rows, page, PAGE_SIZE);
  return (
    <div data-testid="step-detail" data-step={step} className="mb-2 mt-1 rounded-xl bg-subtle px-4 py-3">
      <ul className="divide-y divide-timeline">
        {view.items.map((t) => (
          <li key={`${t.txn_id}-${step}`} data-testid="transaction" className="flex flex-wrap items-baseline gap-x-4 gap-y-1 py-2 text-[13px]">
            <span className="w-14 shrink-0 text-muted-foreground">{shortDate(t.created)}</span>
            <span className="min-w-0 flex-1 truncate" title={t.description ?? undefined}>
              {t.description ?? t.type}
            </span>
            <span className="font-mono text-[12px] text-muted-foreground">{t.txn_id.slice(0, 14)}…</span>
            <span className="w-24 text-right font-mono text-sm">{formatMoney(t.amount, currency)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 text-[13px]">
        {view.pages > 1 ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPage(view.page - 1)}
              disabled={view.page === 0}
              className="rounded-lg border border-border bg-card px-3 py-1 font-semibold disabled:opacity-40"
            >
              Previous
            </button>
            <span data-testid="page-range" className="text-muted-foreground">
              {view.from} to {view.to} of {rows.length}
            </span>
            <button
              type="button"
              onClick={() => setPage(view.page + 1)}
              disabled={view.page >= view.pages - 1}
              className="rounded-lg border border-border bg-card px-3 py-1 font-semibold disabled:opacity-40"
            >
              Next
            </button>
          </div>
        ) : (
          <span className="text-muted-foreground">
            {rows.length} {rows.length === 1 ? "transaction" : "transactions"}
          </span>
        )}
        <span className="font-bold">
          All {rows.length} add up to{" "}
          <span className="font-mono" data-testid="step-total">
            {formatMoney(total, currency)}
          </span>
        </span>
      </div>
    </div>
  );
}

export function FlowView() {
  const [months, setMonths] = useState<string[] | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [open, setOpen] = useState<StepId | null>(null);
  const [detail, setDetail] = useState<{ step: StepId; rows: FlowTransaction[]; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false); // the list of months could not be read: not the same as "no months"
  const [attempt, setAttempt] = useState(0);

  const loadMonths = useCallback(async () => {
    const res = await fetch("/api/flow/months", { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res));
    const body: { months: string[] } = await res.json();
    setMonths(body.months);
    setMonth((current) => (current && body.months.includes(current) ? current : (body.months[0] ?? null)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/flow/months", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(await readError(res));
        const body: { months: string[] } = await res.json();
        setMonths(body.months);
        setMonth(body.months[0] ?? null);
        setLoadFailed(false);
        setError(null);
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

  useEffect(() => {
    if (!month) return;
    let cancelled = false;
    fetch(`/api/flow?month=${month}`, { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          setFlow(await res.json());
          setError(null);
        } else setError(await readError(res));
      })
      .catch(() => !cancelled && setError("Could not reach the API."));
    return () => {
      cancelled = true;
    };
  }, [month]);

  const toggle = useCallback(
    async (step: StepId) => {
      if (open === step) {
        setOpen(null);
        return;
      }
      setOpen(step);
      setDetail(null);
      const res = await fetch(`/api/flow/transactions?month=${month}&step=${step}`, { cache: "no-store" });
      if (res.ok) setDetail({ step, ...(await res.json()) });
      else setError(await readError(res));
    },
    [open, month],
  );

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ingest", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res));
      setOpen(null);
      await loadMonths();
      if (month) {
        const again = await fetch(`/api/flow?month=${month}`, { cache: "no-store" });
        if (again.ok) setFlow(await again.json());
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the API.");
    } finally {
      setBusy(false);
    }
  }, [loadMonths, month]);

  const head = flow ? headline(flow) : null;
  const rows: FlowRow[] = flow ? flowRows(flow) : [];
  const checks = flow ? flowAddsUp(flow) : true;

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">
            Where the money goes{month ? ` · ${monthLabel(month).split(" ")[0]}` : ""}
          </div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]" data-testid="headline">
            {head ? (
              <>
                {head.lead} <span className="text-accent-text">{head.rest}</span>
              </>
            ) : (
              "Where does a $9 payment end up?"
            )}
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          {months && months.length > 0 && (
            <div className="relative">
            <select
              aria-label="Month"
              value={month ?? ""}
              onChange={(e) => {
                setOpen(null);
                setMonth(e.target.value);
              }}
              className="appearance-none rounded-xl border border-border bg-card py-[11px] pl-4 pr-10 text-sm font-semibold text-foreground"
            >
              {months.map((m) => (
                <option key={m} value={m}>
                  {monthLabel(m)}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-3.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            </div>
          )}
          <Button onClick={refresh} disabled={busy} variant="outline" className="h-auto rounded-xl px-4 py-[11px] text-sm font-semibold">
            {busy ? "Reading Stripe…" : "Refresh from Stripe"}
          </Button>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {error}
        </p>
      )}

      {loadFailed && months === null ? (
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
      ) : months === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : months.length === 0 ? (
        <section className="rounded-card border border-border bg-card px-7 py-6">
          <h2 className="text-lg font-extrabold">No money has moved yet</h2>
          <p className="mt-1 max-w-[560px] text-[15px] text-body">
            Make a payment on the pricing page, then choose Refresh from Stripe to read your balance transactions.
          </p>
        </section>
      ) : (
        flow && (
          <>
            <section className="rounded-card border border-border bg-card p-7" aria-label="Money flow">
              <Sankey flow={flow} />
            </section>

            <section className="rounded-card border border-border bg-card px-7 py-2" aria-label="Steps" data-testid="steps">
              {rows.map((row, i) => {
                const expanded = open === row.id;
                const last = i === rows.length - 1;
                return (
                  <div key={row.id} className={last ? "" : "border-b border-timeline"} data-testid="step" data-step={row.id}>
                    <div className="flex items-center gap-4 py-4">
                      <span className={`size-3 shrink-0 rounded-[4px] ${DOT[row.tone]}`} aria-hidden="true" />
                      <div className="min-w-0 flex-1">
                        <div className={row.tone === "payout" ? "font-extrabold" : "font-bold"}>{row.label}</div>
                        <div className="text-[13px] text-muted-foreground">{row.detail}</div>
                      </div>
                      <span className={`font-mono text-base ${AMOUNT[row.tone]}`} data-testid="step-amount">
                        {formatMoney(row.amount, flow.currency)}
                      </span>
                      {row.viewable ? (
                        <button
                          type="button"
                          aria-expanded={expanded}
                          aria-label={`${expanded ? "Hide" : "View"} ${row.label.toLowerCase()}`}
                          onClick={() => toggle(row.id as StepId)}
                          className="w-12 text-right text-[13px] font-semibold text-accent-text hover:underline"
                        >
                          {expanded ? "Hide" : "View"}
                        </button>
                      ) : (
                        <span className="w-12" aria-hidden="true" />
                      )}
                    </div>
                    {expanded &&
                      (detail && detail.step === row.id ? (
                        <TransactionList step={detail.step} currency={flow.currency} rows={detail.rows} total={detail.total} />
                      ) : (
                        <p className="mb-3 text-[13px] text-muted-foreground">Loading transactions…</p>
                      ))}
                  </div>
                );
              })}
            </section>

            {checks ? (
              <p data-testid="adds-up" className="rounded-lg bg-success-bg px-3 py-2 text-[13px] font-semibold text-success">
                {formatMoney(flow.charged, flow.currency)} − fees − refunds − disputes = {formatMoney(flow.net, flow.currency)}, the sum of{" "}
                {month ? monthLabel(month).split(" ")[0] : "the month"}&apos;s balance transactions, to the cent.
              </p>
            ) : (
              <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
                These numbers do not add up, so do not trust them. Refresh from Stripe.
              </p>
            )}

            <section className="rounded-card bg-accent-tint px-6 py-5 text-sm leading-relaxed text-accent-tint-text">
              <span className="font-extrabold">What Stripe is doing:</span> every charge, fee and refund is a{" "}
              <Term>balance_transaction</Term>. A <Term>Payout</Term> bundles them and sends the total to your bank.
            </section>
          </>
        )
      )}
    </>
  );
}
