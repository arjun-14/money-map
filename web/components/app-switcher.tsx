"use client";

import { useApp } from "@/components/use-app";

/** Sidebar block: which app the screens are showing. */
export function AppSwitcher() {
  const app = useApp();

  if (app.status === "visitor") {
    const brand = app.brand;
    return (
      <div className="flex flex-col gap-1.5 rounded-xl border border-border bg-subtle p-3" data-testid="app-switcher">
        <div className="text-[11px] font-bold uppercase tracking-[0.06em] text-muted-foreground">Your app</div>
        <div className="break-words text-sm font-extrabold" data-testid="app-name">
          {brand}
        </div>
      </div>
    );
  }
  return null;
}
