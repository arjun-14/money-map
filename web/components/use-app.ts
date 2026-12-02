"use client";

import { useEffect, useState } from "react";

import { useInitialBrand } from "@/components/app-provider";
import { brandName, clearedSessionCookie, sessionFromCookie } from "@/lib/create-app";

export type AppState = {
  /** `expired`: the visitor had an app, Money Map deleted it after 24 hours, and the stale cookie was cleared. */
  status: "loading" | "safeplate" | "visitor" | "expired";
  /** What sentences call the app: "SafePlate", or the visitor's own name. */
  brand: string;
  original: { month: number; year: number | null };
  /** False until the API has answered: `brand` may come from the cookie and `original` is only a placeholder. */
  ready: boolean;
  /** Whether the app sells a yearly plan. Assumed true until the API answers. */
  hasYearly: boolean;
};

const SAFEPLATE: AppState = { status: "loading", brand: "SafePlate", original: { month: 900, year: 9000 }, ready: false, hasYearly: true };

/** Whose app this browser is looking at. No cookie is the SafePlate demo; a cookie is the visitor's own app. */
export function useApp(): AppState {
  const initialBrand = useInitialBrand();
  const [app, setApp] = useState<AppState>(
    initialBrand ? { ...SAFEPLATE, status: "visitor", brand: initialBrand } : SAFEPLATE,
  );

  useEffect(() => {
    let cancelled = false;
    const session = sessionFromCookie(document.cookie);
    fetch("/api/plans", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404 && session) {
          document.cookie = clearedSessionCookie();
          setApp({ ...SAFEPLATE, status: "expired", ready: true });
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        setApp({
          status: session ? "visitor" : "safeplate",
          brand: brandName(body.product.name),
          original: body.original ?? SAFEPLATE.original,
          ready: true,
          hasYearly: (body.plans ?? []).some((p: { interval: string }) => p.interval === "year"),
        });
      })
      .catch(() => {
        if (!cancelled) setApp({ ...SAFEPLATE, status: session ? "visitor" : "safeplate", ready: true });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return app;
}
