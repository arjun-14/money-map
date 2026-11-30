export type Payment = {
  session_id: string;
  customer_name: string | null;
  card_brand: string | null;
  card_last4: string | null;
  currency: string;
  interval: "month" | "year" | null;
  gross: number;
  fee: number;
  net: number;
  paid_at: number; // unix seconds
  available_on: number; // unix seconds
};

export function shortDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}

/** Stripe's available_on is midnight UTC, so show its UTC day, not the viewer's local day. */
export function shortDateUtc(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
