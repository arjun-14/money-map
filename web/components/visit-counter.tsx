"use client";

import { Analytics } from "@vercel/analytics/next";

import { counted, withoutSessionId } from "@/lib/analytics";

/** Vercel Web Analytics: counts page views, without cookies. It sends nothing from `make dev`. See `counted`
 * for whose views are left out. */
export function VisitCounter() {
  return (
    <Analytics
      beforeSend={(event) =>
        counted(event.url, window.localStorage, navigator.webdriver)
          ? { ...event, url: withoutSessionId(event.url) }
          : null
      }
    />
  );
}
