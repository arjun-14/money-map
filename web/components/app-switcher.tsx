"use client";

import Link from "next/link";

import { useApp } from "@/components/use-app";

const linkClass = "text-[13px] font-semibold text-accent-text underline underline-offset-4";

/** Sidebar block: which app the screens are showing, and the way to switch. */
export function AppSwitcher({ initialBrand = null }: { initialBrand?: string | null }) {
  const app = useApp();

  // While the app is still being looked up, show what the server already knew.
  const brand = app.status === "visitor" ? app.brand : app.status === "loading" ? initialBrand : null;
  if (brand) {
    return (
      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-subtle p-3" data-testid="app-switcher">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Your app</div>
        <div className="break-words text-sm font-extrabold" data-testid="app-name">
          {brand}
        </div>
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
  return null;
}
