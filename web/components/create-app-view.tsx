"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { forgetLastPayment } from "@/lib/last-payment";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Button } from "@/components/ui/button";
import {
  SESSION_COOKIE,
  clearedSessionCookie,
  createAppRequest,
  isSessionId,
  newSessionId,
  previewFor,
  sessionCookie,
  sessionFromCookie,
  shortSession,
} from "@/lib/create-app";

const MIN_PRICE = 5; // the same bounds as the pricing playground, which the API enforces for every app
const MAX_PRICE = 20;

async function readError(res: Response): Promise<string> {
  try {
    const body = await res.json();
    if (typeof body.detail === "string") return body.detail;
  } catch {}
  return `Something went wrong (${res.status}).`;
}

const cardClass = "rounded-card border border-border bg-card";

const subscribeToNothing = () => () => {};

let freshSession: string | null = null; // minted once per page load, so the id shown is the id used

/**
 * Someone who already made an app keeps their id (the cookie, or the copy kept in localStorage after they went
 * back to SafePlate), so making another counts against the same daily limit. A new visitor gets a fresh id,
 * which only becomes their cookie once the app exists.
 */
function currentSession(): string {
  let remembered: string | null = null;
  try {
    remembered = localStorage.getItem(SESSION_COOKIE);
  } catch {}
  return sessionFromCookie(document.cookie) ?? (isSessionId(remembered) ? remembered : (freshSession ??= newSessionId()));
}

export function CreateAppView() {
  const [name, setName] = useState("");
  const [price, setPrice] = useState(12);
  const [yearly, setYearly] = useState(true);
  const session = useSyncExternalStore(subscribeToNothing, currentSession, () => null); // null while rendering on the server
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const preview = previewFor({ name, price, yearly });

  async function create() {
    if (!session) return;
    const before = sessionFromCookie(document.cookie);
    setBusy(true);
    setError(null);
    try {
      document.cookie = sessionCookie(session); // the API reads it to know whose app this is
      const res = await fetch("/api/apps", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(createAppRequest({ name, price, yearly })),
      });
      if (!res.ok) throw new Error(await readError(res));
      try {
        localStorage.setItem(SESSION_COOKIE, session);
      } catch {}
      forgetLastPayment(); // the remembered payment belongs to the previous app
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load on purpose: every screen must read the new app
      window.location.href = "/pricing";
    } catch (e) {
      document.cookie = before ? sessionCookie(before) : clearedSessionCookie(); // nothing was made: leave things as they were
      setError(e instanceof Error ? e.message : "Could not reach the API.");
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen px-8 pb-14 pt-10">
      <div className="mx-auto flex max-w-[1040px] flex-col gap-7">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <Logo size={32} wordmark />
          <div className="flex items-center gap-4">
            <Link href="/" className="text-sm font-semibold text-body hover:text-foreground">
              ← Back
            </Link>
            <ThemeToggle />
          </div>
        </header>

        <div>
          <div className="text-[13px] font-semibold text-muted-foreground">Step 1 of 1</div>
          <h1 className="mt-1.5 text-[32px] font-extrabold tracking-[-0.03em]">Create your own app</h1>
        </div>

        <div className="flex flex-wrap items-start gap-6">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void create();
            }}
            className={`${cardClass} flex min-w-0 flex-[1_1_420px] flex-col gap-6 p-7`}
          >
            <div className="flex flex-col gap-2">
              <label htmlFor="appname" className="text-sm font-bold">
                App name
              </label>
              <input
                id="appname"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="TaskTide"
                maxLength={24}
                className="rounded-xl border border-border bg-card px-3.5 py-[13px] text-base text-foreground placeholder:text-muted-foreground"
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <div className="flex items-baseline justify-between">
                <label htmlFor="mprice" className="text-sm font-bold">
                  Monthly price
                </label>
                <span className="font-mono text-[22px] text-accent-text" data-testid="price-label">
                  {preview.monthLabel}
                </span>
              </div>
              <input
                id="mprice"
                type="range"
                min={MIN_PRICE}
                max={MAX_PRICE}
                step={1}
                value={price}
                onChange={(e) => setPrice(Number(e.target.value))}
                className="h-7 w-full accent-primary"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-3 text-[15px]">
              <input
                type="checkbox"
                checked={yearly}
                onChange={(e) => setYearly(e.target.checked)}
                className="size-5 accent-primary"
              />
              <span>
                Also offer a yearly plan <span className="text-muted-foreground">(2 months free)</span>
              </span>
            </label>

            <div className="flex flex-col gap-3">
              <Button
                type="submit"
                disabled={busy || !session}
                className="h-auto rounded-xl px-5 py-[15px] text-[15px] font-bold"
              >
                {busy ? "Creating in Stripe…" : `Create ${preview.name} in the sandbox`}
              </Button>
              <div className="text-xs text-muted-foreground">Only you can see it. It&apos;s deleted after 24 hours.</div>
              {error && (
                <p role="alert" className="rounded-lg bg-failure-bg px-3 py-2 text-[13px] font-semibold text-failure">
                  {error}
                </p>
              )}
            </div>
          </form>

          <section className="flex min-w-0 flex-[1_1_380px] flex-col gap-4" aria-label="Preview">
            <div className="text-[13px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Live preview</div>
            <div className={`${cardClass} flex flex-col gap-[18px] p-6`} data-testid="preview">
              <div className="flex items-center gap-3">
                <div className="flex size-11 items-center justify-center rounded-xl bg-primary text-xl font-extrabold text-primary-foreground">
                  {preview.initial}
                </div>
                <div>
                  <div className="text-lg font-extrabold" data-testid="preview-name">
                    {preview.name}
                  </div>
                  <div className="text-[13px] text-muted-foreground">Pricing page</div>
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <div className="min-w-[140px] flex-[1_1_140px] rounded-[14px] border-2 border-primary p-4">
                  <div className="text-[13px] font-bold">Pro monthly</div>
                  <div className="mt-1.5 font-mono text-[26px]">
                    {preview.monthLabel}
                    <span className="text-[13px] text-muted-foreground"> /mo</span>
                  </div>
                </div>
                {preview.yearLabel && (
                  <div className="min-w-[140px] flex-[1_1_140px] rounded-[14px] border border-border p-4">
                    <div className="text-[13px] font-bold">Pro yearly</div>
                    <div className="mt-1.5 font-mono text-[26px]">
                      {preview.yearLabel}
                      <span className="text-[13px] text-muted-foreground"> /yr</span>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className={`${cardClass} p-[22px] text-sm leading-relaxed text-body`}>
              <div className="mb-2.5 font-bold text-foreground">What Stripe is doing</div>
              <div className="flex flex-col gap-2 font-mono text-[13px]">
                <div>
                  <span className="text-accent-text">Product</span> &quot;{preview.name}&quot;
                </div>
                <div>
                  <span className="text-accent-text">Price</span> {preview.monthLabel} every month
                </div>
                {preview.yearLabel && (
                  <div>
                    <span className="text-accent-text">Price</span> {preview.yearLabel} every year
                  </div>
                )}
                <div className="text-muted-foreground" data-testid="session-tag">
                  metadata.session = &quot;{session ? shortSession(session) : "mm_…"}&quot;
                </div>
              </div>
              <div className="mt-2.5">
                A Product is what you sell; each Price is one way to pay for it. The session tag keeps your data
                separate from other visitors.
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
