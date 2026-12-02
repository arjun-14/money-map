import type { Cell, EventType } from "@/lib/scenario";

// The event tray is a registry: later slices add upgrades and seats by adding an entry.
export const EVENTS: { type: EventType; label: string; desc: string; icon: string; style: string }[] = [
  {
    type: "fail",
    label: "Card fails",
    desc: "Declined from here on",
    icon: "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M15 9l-6 6M9 9l6 6",
    style: "border-failure bg-failure-bg text-failure",
  },
  {
    type: "recover",
    label: "Fails, then recovers",
    desc: "Declined, retry succeeds",
    icon: "M21 12a9 9 0 1 1-3-6.7M21 4v5h-5",
    style: "border-success bg-success-bg text-success",
  },
  {
    type: "leave",
    label: "Leaves",
    desc: "No renewals after this",
    icon: "M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l-5-5 5-5M5 12h11",
    style: "border-muted-foreground bg-subtle text-body",
  },
];

export const CELL_STYLE: Record<Cell, string> = {
  before: "bg-[repeating-linear-gradient(135deg,var(--cell-before)_0_4px,var(--card)_4px_8px)]",
  checkout: "bg-cell-checkout text-cell-checkout-text",
  paid: "bg-cell-paid",
  covered: "bg-cell-covered",
  recovered: "bg-cell-paid outline outline-[3px] outline-cell-ring",
  pending: "bg-timeline outline outline-2 -outline-offset-2 outline-cell-paid",
  failed: "bg-[repeating-linear-gradient(90deg,var(--cell-failed)_0_6px,var(--cell-failed-hatch)_6px_10px)]",
  cancelled: "border border-dashed border-muted-foreground bg-transparent",
  upcoming: "bg-subtle",
};

export const CELL_LABEL: Record<Cell, string> = {
  before: "not a customer yet",
  checkout: "paid at checkout",
  paid: "paid",
  covered: "covered by a yearly payment",
  recovered: "paid after a retry",
  pending: "invoice ready, not charged yet",
  failed: "payment failed",
  cancelled: "subscription cancelled",
  upcoming: "not played yet",
};

export const LEGEND: Cell[] = ["checkout", "paid", "recovered", "covered", "before", "failed", "cancelled"];

export function EventIcon({ path }: { path: string }) {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}
