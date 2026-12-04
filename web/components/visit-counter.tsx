"use client";

import { Analytics } from "@vercel/analytics/next";

import { withoutSessionId } from "@/lib/analytics";

/** Vercel Web Analytics: counts page views, without cookies. It sends nothing from `make dev`. */
export function VisitCounter() {
  return <Analytics beforeSend={(event) => ({ ...event, url: withoutSessionId(event.url) })} />;
}
