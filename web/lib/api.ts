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

/**
 * The plans of SafePlate, or of one visitor's own app, read live from Stripe through the API.
 * The session is an argument, not read here: a cached function cannot read cookies, and it must be part of the cache key.
 * Short cache so Dashboard edits show up fast.
 */
export async function getPlans(session?: string): Promise<PlanCatalog> {
  "use cache";
  cacheLife("seconds");
  const res = await fetch(`${API_URL}/plans`, {
    headers: session ? { Cookie: `${SESSION_COOKIE}=${session}` } : undefined,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new PlansError(body.detail ?? `Plans request failed (${res.status})`, res.status);
  }
  return res.json();
}
