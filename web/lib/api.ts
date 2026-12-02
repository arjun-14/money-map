import { SESSION_COOKIE } from "@/lib/create-app";
import type { PlanCatalog } from "@/lib/plans";

const API_URL = process.env.API_URL ?? "http://localhost:8000";

/** The API said no. `status` 404 means this visitor has no app (it expired, or was never made). */
export class PlansError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/**
 * The plans of one visitor's app, read live from Stripe through the API. Never cached: making a new app reuses
 * the visitor's session id, so a cached answer would show the previous app.
 */
export async function getPlans(session: string): Promise<PlanCatalog> {
  const res = await fetch(`${API_URL}/plans`, {
    headers: { Cookie: `${SESSION_COOKIE}=${session}` },
    cache: "no-store",
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new PlansError(body.detail ?? `Plans request failed (${res.status})`, res.status);
  }
  return res.json();
}
