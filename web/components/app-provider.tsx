"use client";

import { useEffect, useState } from "react";

import { NoApp } from "@/components/no-app";
import { AppContext, UNKNOWN_APP, useApp, type AppState } from "@/components/use-app";
import { brandName, clearedSessionCookie, sessionFromCookie } from "@/lib/create-app";

/**
 * Loads the visitor's app once for the whole screen, so every part of it learns at the same moment that the app is
 * gone. `initialBrand` is the app's name as the server read it from the cookies: right from the first paint.
 */
export function AppProvider({ initialBrand, children }: { initialBrand: string | null; children: React.ReactNode }) {
  const [app, setApp] = useState<AppState>(
    initialBrand ? { ...UNKNOWN_APP, status: "visitor", brand: initialBrand } : UNKNOWN_APP,
  );

  useEffect(() => {
    if (!sessionFromCookie(document.cookie)) return; // no app: there is nothing to ask for
    let cancelled = false;
    fetch("/api/plans", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404) {
          document.cookie = clearedSessionCookie();
          setApp({ ...UNKNOWN_APP, status: "expired", ready: true });
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        setApp({
          status: "visitor",
          brand: brandName(body.product.name),
          original: body.original ?? UNKNOWN_APP.original,
          ready: true,
          hasYearly: (body.plans ?? []).some((p: { interval: string }) => p.interval === "year"),
        });
      })
      .catch(() => {
        if (!cancelled) setApp((known) => ({ ...known, status: "visitor", ready: true }));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return <AppContext.Provider value={app}>{children}</AppContext.Provider>;
}

/** Swaps the screen for "Create your app first" as soon as the app turns out to be deleted. */
export function UnlessExpired({ children }: { children: React.ReactNode }) {
  return useApp().status === "expired" ? <NoApp expired /> : children;
}
