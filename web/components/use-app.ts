"use client";

import { useEffect, useState } from "react";

import { brandName, clearedSessionCookie, sessionFromCookie } from "@/lib/create-app";

export type AppState = {
  /** `expired`: the visitor had an app, Money Map deleted it after 24 hours, and the stale cookie was cleared. */
  status: "loading" | "safeplate" | "visitor" | "expired";
  /** What sentences call the app: "SafePlate", or the visitor's own name. */
  brand: string;
  original: { month: number; year: number | null };
};

const SAFEPLATE: AppState = { status: "loading", brand: "SafePlate", original: { month: 900, year: 9000 } };

/** Whose app this browser is looking at. No cookie is the SafePlate demo; a cookie is the visitor's own app. */
export function useApp(): AppState {
  const [app, setApp] = useState<AppState>(SAFEPLATE);

  useEffect(() => {
    let cancelled = false;
    const session = sessionFromCookie(document.cookie);
    fetch("/api/plans", { cache: "no-store" })
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 404 && session) {
          document.cookie = clearedSessionCookie();
          setApp({ ...SAFEPLATE, status: "expired" });
          return;
        }
        if (!res.ok) throw new Error(String(res.status));
        const body = await res.json();
        setApp({
          status: session ? "visitor" : "safeplate",
          brand: brandName(body.product.name),
          original: body.original ?? SAFEPLATE.original,
        });
      })
      .catch(() => {
        if (!cancelled) setApp({ ...SAFEPLATE, status: session ? "visitor" : "safeplate" });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return app;
}
