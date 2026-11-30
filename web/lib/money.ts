/** Money is stored as integer minor units; convert only for display. */
export function formatMoney(cents: number, currency: string): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
  })
    .format(cents / 100)
    .replace("-", "−");
}

/** Share of a charge you keep after fees, e.g. "93.8%". */
export function keepRate(net: number, gross: number): string {
  return `${((net / gross) * 100).toFixed(1)}%`;
}
