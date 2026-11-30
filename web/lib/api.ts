import { cacheLife } from "next/cache";

import type { PlanCatalog } from "@/lib/plans";

const API_URL = process.env.API_URL ?? "http://localhost:8000";

/** SafePlate's plans, read live from Stripe through the API. Short cache so Dashboard edits show up fast. */
export async function getPlans(): Promise<PlanCatalog> {
  "use cache";
  cacheLife("seconds");
  const res = await fetch(`${API_URL}/plans`);
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.detail ?? `Plans request failed (${res.status})`);
  }
  return res.json();
}
