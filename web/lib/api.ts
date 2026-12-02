import { cacheLife } from "next/cache";

import { SESSION_COOKIE } from "@/lib/create-app";
import type { PlanCatalog } from "@/lib/plans";

const API_URL = process.env.API_URL ?? "http://localhost:8000";

/** The API said no. `status` 404 with a session means that visitor has no app (it expired, or was never made). */
export class PlansError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function fetchPlans(session?: string): Promise<PlanCatalog> {
  const res = await fetch(`${API_URL}/plans`, {
    headers: session ? { Cookie: `${SESSION_COOKIE}=${session}` } : undefined,
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new PlansError(body.detail ?? `Plans request failed (${res.status})`, res.status);
  }
  return res.json();
}

async function cachedSafePlatePlans(): Promise<PlanCatalog> {
  "use cache";
  cacheLife("seconds");
  return fetchPlans();
}

/**
 * The plans of SafePlate, or of one visitor's own app, read live from Stripe through the API.
 * The session is an argument, not read here: a cookie cannot be read inside a cached function.
 * Only SafePlate's plans are cached (a few seconds, so Dashboard edits show up fast). A visitor's app is never
 * cached: making a new app reuses the visitor's session id, so a cached answer would show the previous app.
 */
export async function getPlans(session?: string): Promise<PlanCatalog> {
  return session ? fetchPlans(session) : cachedSafePlatePlans();
}
