"use client";

import { ChevronDown } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { useApp } from "@/components/use-app";
import { formatMoney } from "@/lib/money";
import {
  CHART,
  bridge,
  bridgeAddsUp,
  churn,
  headline,
  longMonth,
  monthName,
  mrrChange,
  mrrChart,
  recovery,
  shortMonth,
  subscriberDetail,
  type Metrics,
} from "@/lib/metrics";

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {}
  return `Something went wrong (${res.status}).`;
}

function Stat({ label, value, detail, testId }: { label: string; value: string; detail: string; testId: string }) {
  return (
    <div className="flex-[1_1_200px] rounded-[18px] border border-border bg-card p-5" data-testid={testId}>
      <div className="text-[13px] text-muted-foreground">{label}</div>
      <div className="mt-1 font-mono text-[30px]" data-testid="stat-value">
        {value}
      </div>
      <div className="mt-1 text-[13px] text-muted-foreground">{detail}</div>
    </div>
  );
}

function MrrChart({ metrics, selected }: { metrics: Metrics; selected: string }) {
  const { line, area, points } = mrrChart(metrics.months);
  const first = metrics.months[0];
  const last = metrics.months[metrics.months.length - 1];
  const pick = points.find((p) => p.month === selected);
  const alt = `MRR goes from ${formatMoney(first.mrr, metrics.currency)} in ${shortMonth(first.month)} to ${formatMoney(last.mrr, metrics.currency)} in ${shortMonth(last.month)}`;
  return (
    <svg viewBox={`0 0 ${CHART.width} 240`} className="mt-3 block h-auto w-full" role="img" aria-label={alt} data-testid="mrr-chart">
      <line x1={CHART.left} y1={CHART.bottom} x2={CHART.right + 4} y2={CHART.bottom} className="stroke-border" />
      <line x1={CHART.left} y1={(CHART.top + CHART.bottom) / 2} x2={CHART.right + 4} y2={(CHART.top + CHART.bottom) / 2} className="stroke-timeline" />
      <line x1={CHART.left} y1={CHART.top} x2={CHART.right + 4} y2={CHART.top} className="stroke-timeline" />
      <path d={area} className="fill-accent-tint" />
      <path d={line} className="fill-none stroke-primary" strokeWidth={3} strokeLinejoin="round" />
      {pick && (
        <>
          <circle cx={pick.x} cy={pick.y} r={6} className="fill-primary stroke-card" strokeWidth={3} />
          <text
            x={pick.x > CHART.right - 60 ? pick.x - 10 : pick.x < CHART.left + 60 ? pick.x + 10 : pick.x}
            y={pick.y + 24}
            textAnchor={pick.x > CHART.right - 60 ? "end" : pick.x < CHART.left + 60 ? "start" : "middle"}
            className="fill-foreground font-mono text-[13px] font-bold"
          >
            {formatMoney(metrics.months.find((m) => m.month === selected)?.mrr ?? 0, metrics.currency)}
          </text>
        </>
      )}
      <text x={CHART.left} y={232} className="fill-muted-foreground font-mono text-[12px]">
        {shortMonth(first.month)}
      </text>
      <text x={CHART.right + 4} y={232} textAnchor="end" className="fill-muted-foreground font-mono text-[12px]">
        {shortMonth(last.month)}
      </text>
    </svg>
  );
}

export function MetricsView() {
  const app = useApp();
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [month, setMonth] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false); // the numbers could not be read: not the same as "no numbers yet"
  const [attempt, setAttempt] = useState(0);

  const load = useCallback(async () => {
    const res = await fetch("/api/metrics", { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res));
    const body: Metrics = await res.json();
    setMetrics(body);
    setMonth((current) =>
      current && body.months.some((m) => m.month === current) ? current : (body.months[body.months.length - 1]?.month ?? null),
    );
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/metrics", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (!res.ok) throw new Error(await readError(res));
        const body: Metrics = await res.json();
        setMetrics(body);
        setMonth(body.months[body.months.length - 1]?.month ?? null);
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

  const refresh = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/ingest", { method: "POST" });
      if (!res.ok) throw new Error(await readError(res));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not reach the API.");
    } finally {
      setBusy(false);
    }
  }, [load]);

  const index = metrics && month ? metrics.months.findIndex((m) => m.month === month) : -1;
  const current = metrics && index >= 0 ? metrics.months[index] : null;
  const currency = metrics?.currency ?? "usd";

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">
            Founder metrics{current ? ` · ${longMonth(current.month)}` : ""}
          </div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]" data-testid="headline">
            {current && metrics ? headline(metrics.months, index, currency, app.brand) : `How is ${app.brand} doing?`}
          </h1>
        </div>
        <div className="flex items-center gap-2.5">
          {metrics && metrics.months.length > 0 && (
            <div className="relative">
              <select
                aria-label="Month"
                value={month ?? ""}
                onChange={(e) => setMonth(e.target.value)}
                className="appearance-none rounded-xl border border-border bg-card py-[11px] pl-4 pr-10 text-sm font-semibold text-foreground"
              >
                {[...metrics.months].reverse().map((m) => (
                  <option key={m.month} value={m.month}>
                    {longMonth(m.month)}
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

      {loadFailed && metrics === null ? (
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
      ) : metrics === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : !current ? (
        <section className="rounded-card border border-border bg-card px-7 py-6" data-testid="no-metrics">
          <h2 className="text-lg font-extrabold">No subscribers to measure yet</h2>
          <p className="mt-1 max-w-[560px] text-[15px] text-body">
            Play a year in the{" "}
            <a href="/time-machine" className="font-semibold text-accent-text hover:underline">
              time machine
            </a>
            , then choose Refresh from Stripe. These numbers are read from that year&apos;s subscriptions and invoices.
          </p>
        </section>
      ) : (
        <>
          <p className="-mt-2 text-[13px] text-muted-foreground" data-testid="coverage">
            The latest time machine year: {metrics.customers} customers, read from Stripe&apos;s subscriptions and invoices.
            Play a new year, then refresh.
          </p>

          <div className="flex flex-wrap gap-4">
            <div className="flex-[1_1_200px] rounded-[18px] bg-key-card p-5 text-key-card-foreground" data-testid="stat-mrr">
              <div className="text-[13px] text-key-card-muted">MRR</div>
              <div className="mt-1 font-mono text-[30px]" data-testid="stat-value">
                {formatMoney(current.mrr, currency)}
              </div>
              <div className="mt-1 text-[13px] text-key-card-muted">{mrrChange(metrics.months, index, currency)}</div>
            </div>
            <Stat label="Active subscribers" value={String(current.active_subscribers)} detail={subscriberDetail(current)} testId="stat-subscribers" />
            <Stat label="Churn" {...churn(current)} testId="stat-churn" />
            <Stat label="Failed payments recovered" {...recovery(current)} testId="stat-recovery" />
          </div>

          <section className="rounded-card border border-border bg-card px-7 py-6" aria-label="MRR over the year">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="font-bold">MRR over {app.brand}&apos;s year</div>
              <div className="text-[13px] text-muted-foreground">From test clock data</div>
            </div>
            <MrrChart metrics={metrics} selected={current.month} />
          </section>

          <div className="flex flex-wrap gap-5">
            <section className="min-w-0 flex-[999_1_380px] rounded-card border border-border bg-card px-7 py-[22px]" data-testid="bridge">
              <div className="mb-2 font-bold">Where {monthName(current.month)}&apos;s MRR came from</div>
              {bridge(current).map((row) => (
                <div key={row.label} className="flex justify-between border-b border-timeline py-2.5">
                  <span>{row.label}</span>
                  <span className={`font-mono ${row.tone === "gain" ? "text-success" : row.tone === "loss" ? "text-failure" : ""}`}>
                    {row.amount > 0 && row.tone === "gain" ? "+" : ""}
                    {formatMoney(row.amount, currency)}
                  </span>
                </div>
              ))}
              <div className="flex justify-between py-2.5 font-extrabold">
                <span>Ending MRR</span>
                <span className="font-mono" data-testid="bridge-ending">
                  {formatMoney(current.mrr, currency)}
                </span>
              </div>
            </section>

            <section className="min-w-0 flex-[1_1_280px] rounded-card border border-border bg-card px-7 py-[22px]" data-testid="net-revenue">
              <div className="mb-2 font-bold">Collected in {monthName(current.month)}</div>
              <div className="flex justify-between border-b border-timeline py-2.5">
                <span>Charged</span>
                <span className="font-mono" data-testid="collected-charged">
                  {formatMoney(current.charged, currency)}
                </span>
              </div>
              <div className="flex justify-between border-b border-timeline py-2.5">
                <span>Stripe fees</span>
                <span className="font-mono text-fee-text" data-testid="collected-fees">
                  {formatMoney(-current.fees, currency)}
                </span>
              </div>
              <div className="flex justify-between py-2.5 font-extrabold">
                <span>You keep</span>
                <span className="font-mono" data-testid="collected-net">
                  {formatMoney(current.net, currency)}
                </span>
              </div>
            </section>
          </div>

          {!bridgeAddsUp(current) && (
            <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
              These numbers do not add up, so do not trust them. Refresh from Stripe.
            </p>
          )}
        </>
      )}
    </>
  );
}
