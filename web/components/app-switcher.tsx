"use client";

import Link from "next/link";

import { useApp } from "@/components/use-app";
import { clearedSessionCookie } from "@/lib/create-app";

/** Leave a visitor's own app and go back to the demo. A full page load, so every screen reads SafePlate again. */
export function backToSafePlate() {
  document.cookie = clearedSessionCookie();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- a full load on purpose: every screen must read SafePlate again
  window.location.href = "/pricing";
}

const linkClass = "text-[13px] font-semibold text-accent-text underline underline-offset-4";

/** Sidebar block: which app the screens are showing, and the way to switch. */
export function AppSwitcher() {
  const app = useApp();

  if (app.status === "visitor") {
    return (
      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-subtle p-3" data-testid="app-switcher">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Your app</div>
        <div className="break-words text-sm font-extrabold" data-testid="app-name">
          {app.brand}
        </div>
        <button type="button" onClick={backToSafePlate} className={`${linkClass} self-start`}>
          Back to SafePlate
        </button>
      </div>
    );
  }
  if (app.status === "expired") {
    return (
      <div role="status" className="flex flex-col gap-1.5 rounded-xl border border-border bg-subtle p-3" data-testid="app-switcher">
        <div className="text-[13px] leading-snug text-body">Your app was deleted after 24 hours.</div>
        <Link href="/create" className={`${linkClass} self-start`}>
          Create a new one
        </Link>
      </div>
    );
  }
  return (
    <Link href="/create" className={`${linkClass} px-1`} data-testid="app-switcher">
      Create your own app →
    </Link>
  );
}
