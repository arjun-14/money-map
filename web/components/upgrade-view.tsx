"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import {
  DEFAULT_DAY,
  FIRST_DAY,
  LAST_DAY,
  creditTotal,
  dayLabel,
  explainLine,
  monthSplit,
  type Preview,
  type Upgrade,
  type UpgradeLine,
} from "@/lib/upgrade";

const PREVIEW_DELAY_MS = 250; // wait for the slider to settle before asking Stripe

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {}
  return `Something went wrong (${res.status}).`;
}

function Term({ children }: { children: React.ReactNode }) {
  return <span className="font-mono text-[13px] text-accent-text">{children}</span>;
}

function LineRow({ line, currency }: { line: UpgradeLine; currency: string }) {
  const credit = line.amount < 0;
  return (
    <div data-testid="invoice-line" className="flex justify-between gap-4 border-b border-timeline py-[13px]">
      <div>
        <div className="text-[15px] font-semibold">{line.description}</div>
        <div className="mt-0.5 text-[13px] text-muted-foreground" data-testid="line-explanation">
          {explainLine(line)}
        </div>
      </div>
      <span className={`whitespace-nowrap font-mono text-base ${credit ? "text-success" : ""}`}>
        {formatMoney(line.amount, currency)}
      </span>
    </div>
  );
}

export function UpgradeView() {
  const [upgrade, setUpgrade] = useState<Upgrade | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [day, setDay] = useState(DEFAULT_DAY);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewDay, setPreviewDay] = useState<number | null>(null); // the day the shown preview is for
  const [busy, setBusy] = useState<"setup" | "confirm" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/upgrades/latest")
      .then(async (res) => {
        if (cancelled) return;
        if (res.ok) {
          const saved: Upgrade = await res.json();
          setUpgrade(saved);
          if (saved.day) setDay(saved.day);
        } else if (res.status !== 404) {
          setError(await readError(res));
        }
      })
      .catch(() => !cancelled && setError("Could not reach the API."))
      .finally(() => !cancelled && setLoaded(true));
    return () => {
      cancelled = true;
    };
  }, []);

  const ready = upgrade?.status === "ready";
  const upgradeId = upgrade?.upgrade_id;

  // Ask Stripe for the invoice preview whenever the day settles.
  useEffect(() => {
    if (!ready || !upgradeId) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(`/api/upgrades/${upgradeId}/preview?day=${day}`);
        if (cancelled) return;
        if (res.ok) {
          setPreview(await res.json());
          setPreviewDay(day);
          setError(null);
        } else setError(await readError(res));
      } catch {
        if (!cancelled) setError("Could not reach the API.");
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [ready, upgradeId, day]);

  const setup = useCallback(async () => {
    setBusy("setup");
    setError(null);
    setPreview(null);
    setPreviewDay(null);
    try {
      const res = await fetch("/api/upgrades", { method: "POST" });
      if (res.ok) setUpgrade(await res.json());
      else setError(await readError(res));
    } catch {
      setError("Could not reach the API.");
    } finally {
      setBusy(null);
    }
  }, []);

  const confirm = useCallback(async () => {
    if (!upgradeId) return;
    setBusy("confirm");
    setError(null);
    try {
      const res = await fetch(`/api/upgrades/${upgradeId}/confirm`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ day }),
      });
      if (res.ok) setUpgrade(await res.json());
      else setError(await readError(res));
    } catch {
      setError("Could not reach the API.");
    } finally {
      setBusy(null);
    }
  }, [upgradeId, day]);

  const name = upgrade?.customer_name ?? "Priya";
  const result = upgrade?.result ?? null;
  const previewing = ready && previewDay !== day;
  const shown = result ?? preview;
  const split = monthSplit(day);
  const credit = shown ? creditTotal(shown.lines) : 0;
  const currency = shown?.currency ?? "usd";

  return (
    <>
      <div>
        <div className="text-[13px] font-semibold text-muted-foreground">Upgrades · {name}, SafePlate Pro monthly</div>
        <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">What happens when a customer changes plans mid month?</h1>
      </div>

      <div role="group" aria-label="Change type" className="inline-flex self-start rounded-xl bg-subtle p-1">
        <button
          type="button"
          aria-pressed="true"
          className="min-h-10 rounded-[9px] bg-card px-4 py-2.5 text-sm font-bold text-accent-text shadow-sm"
        >
          Upgrade to yearly
        </button>
        <button
          type="button"
          disabled
          title="Coming in a later slice"
          className="min-h-10 cursor-not-allowed rounded-[9px] px-4 py-2.5 text-sm font-bold text-muted-foreground"
        >
          Add a seat · soon
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
          {error}
        </p>
      )}

      {!upgrade ? (
        <section className="flex flex-col items-start gap-3 rounded-card border border-border bg-card px-7 py-6" aria-label="Set up">
          <h2 className="text-lg font-extrabold">Start with one customer</h2>
          <p className="max-w-[560px] text-[15px] text-body">
            Money Map creates <Term>Priya</Term> on a monthly SafePlate plan, on a Stripe test clock frozen at December 1, 2026. Then you pick the day she switches to yearly.
          </p>
          <Button onClick={setup} disabled={!loaded || busy !== null} className="h-auto rounded-xl px-[18px] py-3 text-sm font-bold">
            {busy === "setup" ? "Setting up…" : "Set up the customer"}
          </Button>
        </section>
      ) : (
        <>
          <section className="flex flex-col gap-3.5 rounded-card border border-border bg-card px-7 py-6" aria-label="Upgrade day">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <label htmlFor="day" className="font-bold">
                {result ? "Upgraded on" : "Change happens on"}
              </label>
              <span className="font-mono text-[22px] text-accent-text" data-testid="day-label">
                {dayLabel(day)}
              </span>
            </div>
            <input
              id="day"
              type="range"
              min={FIRST_DAY}
              max={LAST_DAY}
              step={1}
              value={day}
              disabled={!ready || busy !== null}
              onChange={(e) => setDay(Number(e.target.value))}
              className="h-7 w-full accent-primary disabled:opacity-60"
            />
            <div className="flex h-10 overflow-hidden rounded-[10px] text-xs font-bold" aria-hidden="true">
              <div
                className="flex items-center justify-center bg-accent-tint text-accent-tint-text transition-[flex] duration-200"
                style={{ flex: split.used }}
              >
                {split.used >= 4 ? `${split.used} days used` : ""}
              </div>
              <div
                className="flex items-center justify-center bg-success-bg text-success transition-[flex] duration-200"
                style={{ flex: split.left }}
              >
                {split.left >= 4 ? `${split.left} days left` : ""}
              </div>
            </div>
            <div className="flex justify-between font-mono text-xs text-muted-foreground">
              <span>Dec 1 · paid $9.00</span>
              <span>Jan 1 · next renewal</span>
            </div>
          </section>

          <div className="flex flex-wrap gap-5">
            <section className="min-w-0 flex-[999_1_420px] rounded-card border border-border bg-card px-7 py-6" aria-label="Invoice">
              <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
                <div className="font-extrabold">
                  {result ? `Charged when ${name} upgraded` : `Charged today when ${name} upgrades`}
                </div>
                <span className="rounded-full bg-accent-tint px-2.5 py-1 text-xs font-bold text-accent-tint-text">
                  {result ? "Real invoice" : "Invoice preview"}
                </span>
              </div>

              <div className={previewing && !result ? "opacity-60 transition-opacity" : "transition-opacity"} aria-busy={previewing}>
                {shown ? (
                  shown.lines.map((line, i) => <LineRow key={`${line.description}-${i}`} line={line} currency={currency} />)
                ) : (
                  <p className="py-6 text-sm text-muted-foreground">Asking Stripe for the preview…</p>
                )}
                {shown && (
                  <div className="flex justify-between pt-3.5 text-lg font-extrabold">
                    <span>{result ? "Charged" : "Charged today"}</span>
                    <span className="font-mono" data-testid={result ? "invoice-total" : "preview-total"}>
                      {formatMoney(shown.total, currency)}
                    </span>
                  </div>
                )}
              </div>

              {result ? (
                <div className="mt-5 flex flex-col gap-3">
                  <p
                    data-testid="match"
                    className={`rounded-lg px-3 py-2 text-[13px] font-semibold ${
                      result.preview_total === result.total ? "bg-success-bg text-success" : "bg-failure-bg text-failure"
                    }`}
                  >
                    {result.preview_total === result.total
                      ? `The preview said ${formatMoney(result.preview_total, result.currency)} and Stripe charged ${formatMoney(result.total, result.currency)}. They match.`
                      : `The preview said ${formatMoney(result.preview_total, result.currency)} but Stripe charged ${formatMoney(result.total, result.currency)}.`}
                  </p>
                  <Button onClick={setup} disabled={busy !== null} variant="outline" className="h-auto self-start rounded-xl px-[18px] py-3 text-sm font-bold">
                    {busy === "setup" ? "Setting up…" : "Start over with a new customer"}
                  </Button>
                </div>
              ) : (
                <Button
                  onClick={confirm}
                  disabled={!preview || previewing || busy !== null}
                  className="mt-[18px] h-auto rounded-xl px-[18px] py-3 text-sm font-bold"
                >
                  {busy === "confirm" ? "Upgrading in the sandbox…" : "Confirm upgrade in the sandbox"}
                </Button>
              )}
            </section>

            <section className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
              <div className="rounded-card bg-key-card p-[22px] text-key-card-foreground">
                <div className="text-[13px] text-key-card-muted">
                  {result ? "You keep, after Stripe's fee" : `${name}'s credit for unused days`}
                </div>
                <div className="mt-1 font-mono text-4xl tracking-[-0.02em]" data-testid="key-number">
                  {shown ? formatMoney(result ? result.net : credit, currency) : "—"}
                </div>
                <div className="mt-1 text-[13px] text-key-card-muted">
                  {result
                    ? `of ${formatMoney(result.total, result.currency)} charged, ${formatMoney(result.fee, result.currency)} went to Stripe`
                    : `taken off the yearly price because ${name} switched on ${dayLabel(day)}`}
                </div>
              </div>
              <div className="rounded-card border border-border bg-card p-5 text-sm leading-relaxed text-body">
                <div className="mb-2 font-bold text-foreground">What Stripe is doing</div>
                <div className="flex flex-col gap-2.5">
                  <div>
                    Money Map asks Stripe for an <Term>invoice preview</Term> before anything changes, so the numbers here are Stripe&apos;s own math.
                  </div>
                  <div>
                    Confirming updates the <Term>Subscription</Term> to the yearly <Term>Price</Term> and charges right away. The unused monthly days come back as a credit, a <Term>proration</Term>. The renewal date stays on the 1st, so the yearly plan runs until December 1, 2027.
                  </div>
                  <div className="text-xs text-muted-foreground">Stripe prorates to the second, so real amounts can differ by a few cents from hand math.</div>
                </div>
              </div>
            </section>
          </div>
        </>
      )}
    </>
  );
}
